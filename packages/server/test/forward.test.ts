import { execFile } from 'node:child_process'
import { getRequestListener } from '@hono/node-server'
import { createServer, request } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { once } from 'node:events'
import { expect, test, vi } from 'vitest'
import { Forwards, sameOwner } from '../src/browser/forward.js'
import { mountForwards } from '../src/app/forward-routes.js'
import { Hono } from 'hono'
import type { Socket } from 'node:net'

async function fixture() {
  const site = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.end(
      JSON.stringify({
        host: req.headers.host,
        auth: req.headers.authorization,
        proxy: req.headers['proxy-authorization'],
        url: req.url,
      }).replaceAll('<', '\\u003c'),
    )
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  const port = (site.address() as AddressInfo).port
  const dial = vi.fn(async (p: number, host?: string) => {
    if (p !== port || host !== '127.0.0.1') throw new Error('Not the mock endpoint')
    const socket = connect(port, '127.0.0.1')
    await once(socket, 'connect')
    return socket
  })
  const owner = vi.fn(async (_socket: Socket) => true)
  const remote = vi.fn((id: string) => id === 'registered')
  const close = vi.fn()
  const forwards = new Forwards({
    remote,
    blocked: (p) => p === 47800,
    owner,
    open: async () => ({ open: dial, close, closed: false }),
  })
  const input = { host: 'registered', port, minutes: 1 }
  const dispose = async () => {
    await forwards.close()
    site.closeAllConnections()
    site.close()
  }
  return { input, forwards, owner, remote, dial, dispose, close }
}
function read(url: string, headers: Record<string, string> = {}, path = '/callback?private=1') {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(url, { headers, path, agent: false }, (res) => {
      let text = ''
      res.on('data', (chunk) => (text += chunk))
      res.on('end', () => resolve({ status: res.statusCode!, text }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('fixed authenticated endpoint falls back from a busy port and never leaks credentials or accepts a new destination', async ({
  onTestFinished,
}) => {
  const f = await fixture()
  onTestFinished(f.dispose)
  const { first, stop } = await f.forwards.start(f.input)
  expect(first.local).not.toBe(first.port)
  const url = new URL(first.url)
  expect(url.hostname).toBe('127.0.0.1')
  expect(url.password).toHaveLength(43)
  expect((await read(url.origin)).status).toBe(407)
  expect((await read(first.url, { authorization: 'Basic invalid' })).status).toBe(407)
  expect((await read(first.url, { host: 'other.invalid' })).status).toBe(400)
  expect((await read(first.url, {}, 'http://other.invalid/')).status).toBe(400)
  f.owner.mockResolvedValueOnce(false)
  expect((await read(first.url)).status).toBe(403)
  expect(f.dial).not.toHaveBeenCalled()
  const reply = await read(first.url, { 'proxy-authorization': 'private' })
  expect(reply.status).toBe(200)
  expect(JSON.parse(reply.text)).toEqual({ url: '/callback?private=1', host: '127.0.0.1:' + first.port })
  expect(f.dial).toHaveBeenCalledWith(first.port, '127.0.0.1')
  const list = f.forwards.list()
  expect(list[0]?.requests).toBe(6)
  expect(list[0]?.log.map((l) => l.status)).toEqual([407, 407, 400, 400, 403, 200])
  expect(JSON.stringify(list)).not.toMatch(/private|callback|pitter:/)
  await stop()
  expect(f.close).toHaveBeenCalled()
  await expect(read(first.url)).rejects.toMatchObject({ code: 'ECONNREFUSED' })
})

test('reserved ports, unknown devices, invalid lifetime and occupied explicit port fail closed', async ({
  onTestFinished,
}) => {
  const f = await fixture()
  onTestFinished(f.dispose)
  for (const bad of [
    { port: 47800 },
    { local: 47800 },
    { port: 0 },
    { host: 'unknown' },
    { minutes: 121 },
    { local: f.input.port },
  ])
    await expect(f.forwards.start({ ...f.input, ...bad })).rejects.toThrow()
  expect(f.forwards.list()).toEqual([])
})

test('expiry, revocation and server shutdown close listeners and independent leases', async ({ onTestFinished }) => {
  const f = await fixture()
  onTestFinished(f.dispose)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const a = await f.forwards.start(f.input)
    await vi.advanceTimersByTimeAsync(60000)
    await a.ended
    expect(f.forwards.list()).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
  const b = await f.forwards.start(f.input)
  f.remote.mockReturnValue(false)
  f.forwards.revoke()
  await b.ended
  await expect(read(b.first.url)).rejects.toMatchObject({ code: 'ECONNREFUSED' })
  f.remote.mockReturnValue(true)
  const c = await f.forwards.start(f.input)
  await f.forwards.close()
  await expect(read(c.first.url)).rejects.toMatchObject({ code: 'ECONNREFUSED' })
})

test('cancelling the CLI stream releases its listener and the list contains no secret', async ({ onTestFinished }) => {
  const f = await fixture()
  onTestFinished(f.dispose)
  const app = new Hono()
  const headers = { authorization: 'Bearer temporary-fixture' }
  app.use('/forwards', async (c, next) => {
    if (c.req.header('authorization') !== headers.authorization) return c.body(null, 401)
    await next()
  })
  mountForwards(app, { pick: () => [{ id: f.input.host, isLocal: false }] } as never, f.forwards)
  const server = createServer(getRequestListener(app.fetch))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })
  const signal = new AbortController()
  const res = await fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/forwards', {
    method: 'POST',
    headers,
    body: JSON.stringify(f.input),
    signal: signal.signal,
  })
  const reader = res.body!.getReader()
  const first = JSON.parse(new TextDecoder().decode((await reader.read()).value))
  expect((await app.request('/forwards', { headers })).status).toBe(200)
  expect(await (await app.request('/forwards', { headers })).text()).not.toContain(new URL(first.url).password)
  signal.abort()
  await expect.poll(() => f.forwards.list()).toHaveLength(0)
  await expect(read(first.url)).rejects.toMatchObject({ code: 'ECONNREFUSED' })
})

test.skipIf(process.platform !== 'darwin')(
  'macOS client owner check recognizes only the mock client socket',
  async ({ onTestFinished }) => {
    const f = await fixture()
    onTestFinished(f.dispose)
    f.owner.mockImplementation(sameOwner)
    const lease = await f.forwards.start(f.input)
    expect((await read(lease.first.url)).status).toBe(200)
    // Use stdin to avoid putting even a temporary credential in process arguments.
    const body = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        '/usr/bin/curl',
        ['-q', '--noproxy', '*', '--fail', '--config', '-'],
        { timeout: 4000, env: {} },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      )
      child.stdin!.end('url = "' + lease.first.url + 'callback"\n')
    })
    expect(JSON.parse(body)).toEqual({ host: '127.0.0.1:' + f.input.port, url: '/callback' })
  },
)
