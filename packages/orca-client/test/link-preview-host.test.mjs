import { EventEmitter } from 'node:events'
import { BlockList, isIP } from 'node:net'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { expect, test, vi } from 'vitest'
import { orcaSource } from '../../../scripts/orca-source.mjs'

// Exercise the pinned host code, without importing Electron or giving it a network transport.
const source = join(await orcaSource(), 'src/main')
const bundle = await build({
  stdin: {
    resolveDir: source,
    contents: `
      export { isPublicIpAddress } from './network/public-ip-address'
      export { fetchLinkPreviewResource } from './link-preview/link-preview-page-fetch'
    `,
  },
  platform: 'node',
  format: 'cjs',
  bundle: true,
  write: false,
  plugins: [
    {
      name: 'mock-preview-transport',
      setup(builder) {
        builder.onResolve({ filter: /^(\.\.\/network\/|\.\/link-preview-route$)/ }, ({ path }) =>
          path === '../network/public-ip-address' ? undefined : { path, external: true },
        )
      },
    },
  ],
})

function host() {
  const lookup = vi.fn()
  const route = vi.fn(() => ({ kind: 'direct' }))
  const proxy = vi.fn()
  const get = vi.fn((url, options, respond) => {
    const outgoing = new EventEmitter()
    options.lookup(url.hostname, {}, (error) => {
      if (error) queueMicrotask(() => outgoing.emit('error', error))
      else respond({ statusCode: 302, headers: { location: '/next' }, destroy() {} })
    })
    return outgoing
  })
  const modules = {
    'node:net': { BlockList, isIP },
    'node:dns': { lookup },
    'node:http': { get },
    'node:https': { get },
    './link-preview-route': { linkPreviewRoute: route },
    '../network/main-session-fetch': { mainSessionFetch: proxy },
    '../network/http-client': {},
    '../network/proxy-settings': {},
    '../network/proxy-session-readiness-listeners': {},
  }
  const module = {}
  runInNewContext(bundle.outputFiles[0].text, {
    URL,
    module,
    require(name) {
      if (!Object.hasOwn(modules, name)) throw new Error('Unexpected dependency ' + name)
      return modules[name]
    },
  })
  const preview = () =>
    module.exports.fetchLinkPreviewResource('https://example.org/', {
      kind: 'page',
      signal: new AbortController().signal,
      maxBytes: 1024,
      mimeTypes: new Set(['text/html']),
    })
  return { preview, lookup, route, proxy, get, isPublic: module.exports.isPublicIpAddress }
}

test('the pinned host rejects special addresses, including embedded private IPv4', () => {
  const { isPublic } = host()
  for (const address of [
    'invalid',
    '0.0.0.0',
    '127.0.0.1',
    '10.0.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '100.64.0.0',
    '100.127.255.255',
    '169.254.169.254',
    '192.0.2.1',
    '224.0.0.1',
    '::',
    '::1',
    'fd00::1',
    'fe80::1%eth0',
    '2001:db8::1',
    '::ffff:127.0.0.1',
    '64:ff9b::a00:1',
  ])
    expect(isPublic(address), address).toBe(false)
  for (const address of ['8.8.8.8', '2606:4700:4700::1111']) expect(isPublic(address), address).toBe(true)
})

const answers =
  (...addresses) =>
  (_host, _options, done) =>
    done(
      null,
      addresses.map((address) => ({ address, family: isIP(address) })),
    )

test('direct requests reject empty and mixed DNS answers before any redirect', async () => {
  for (const answer of [answers(), answers('8.8.8.8', 'fd00::1')]) {
    const { preview, lookup, route } = host()
    lookup.mockImplementation(answer)
    expect(await preview()).toBeNull()
    expect(lookup).toHaveBeenCalledWith('example.org', { all: true }, expect.any(Function))
    expect(route).toHaveBeenCalledTimes(1)
  }
})

test('even a relative redirect opens a fresh guarded connection and rejects rebinding', async () => {
  const { preview, lookup, get } = host()
  lookup.mockImplementationOnce(answers('8.8.8.8')).mockImplementation(answers('169.254.169.254'))
  expect(await preview()).toBeNull()
  expect(get.mock.calls.map(([url]) => url.pathname)).toEqual(['/', '/next'])
  expect(lookup.mock.calls.map(([name]) => name)).toEqual(['example.org', 'example.org'])
})

test('proxy resolution stays remote and a private redirect literal never reaches a transport', async () => {
  const { preview, lookup, route, proxy, get } = host()
  route.mockReturnValue({ kind: 'proxy' })
  proxy.mockResolvedValue(Response.redirect('https://[::1]/'))
  expect(await preview()).toBeNull()
  expect(proxy).toHaveBeenCalledExactlyOnceWith('https://example.org/', expect.objectContaining({ redirect: 'manual' }))
  expect(lookup).not.toHaveBeenCalled()
  expect(get).not.toHaveBeenCalled()
})

test('a new host after a proxy redirect is routed again and checked on a direct hop', async () => {
  const { preview, lookup, route, proxy } = host()
  route.mockReturnValueOnce({ kind: 'proxy' })
  proxy.mockResolvedValue(Response.redirect('https://other.example.org/'))
  lookup.mockImplementation(answers('192.168.1.1'))
  expect(await preview()).toBeNull()
  expect(route.mock.calls.map(([url]) => url.hostname)).toEqual(['example.org', 'other.example.org'])
  expect(lookup).toHaveBeenCalledExactlyOnceWith('other.example.org', { all: true }, expect.any(Function))
})
