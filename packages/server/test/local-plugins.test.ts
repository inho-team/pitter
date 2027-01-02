import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { PluginEdit } from '@pitter/protocol'
import { plugins, activePluginEndpoints, pluginServers } from '../src/hosts/local-plugins.js'
import type { PluginTransport } from '../src/hosts/local-plugins-remote.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { sha256 } from '../src/projects/git-contents.js'
import { openStore } from '../src/storage/store.js'
import { SettingsError } from '../src/hosts/settings-error.js'

const sha = 'a'.repeat(40)
const endpoint = 'https://example.com/mcp'
const target = { id: 'sample.docs', version: '1.0.0' }
const manifest = { ...target, publisher: 'Sample', name: 'Docs', mcpServers: { docs: { url: endpoint } } }
const input = 'sample/docs'
const install = { kind: 'pluginInstall', source: { kind: 'git', input } } as const
const raw = 'https://raw.githubusercontent.com/'
const file = raw + input + '/' + sha + '/pitter-plugin.json'
const head = 'https://api.github.com/repos/' + input + '/commits/HEAD'
const body = JSON.stringify(manifest)
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-plugins-'))
  let store = openStore(dir)
  const projects = new LocalProjects(store, () => {})
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const files = new Map([
    [head, sha],
    [file, body],
  ])
  const requests: string[] = []
  const transport: PluginTransport = {
    async get(url) {
      requests.push(url)
      const text = files.get(url)
      return text === undefined ? null : Buffer.from(text)
    },
    async resolve() {
      return [{ address: '93.184.216.34', family: 4 }]
    },
  }
  return {
    files,
    requests,
    transport,
    reopen() {
      store.close()
      store = openStore(dir)
    },
    save: (key: string, value: unknown) => store.setSetting(key, value),
    change: (edit?: PluginEdit) => plugins(store, projects, edit, transport),
    active: () => activePluginEndpoints(store),
    listed: () => pluginServers(store),
  }
}
test('approval pins the reviewed commit and activation follows persisted switches and removal', async () => {
  const f = fixture()
  const { review } = await f.change(install)
  expect(review?.details).toEqual([
    'https://github.com/sample/docs/tree/' + sha,
    'sample.docs · 1.0.0',
    'SHA-256 · ' + sha256(body),
    'docs · ' + endpoint,
  ])
  expect((await f.change()).items).toEqual([])
  f.files.delete(head)
  const approve = { kind: 'pluginApprove', token: review!.token } as const
  const result = await f.change(approve)
  expect(result.items).toMatchObject([{ ...target, status: 'enabled' }])
  expect(f.requests).toEqual([head, file, file])
  await expect(f.change(approve)).rejects.toThrow(SettingsError)
  expect(f.active()).toEqual([])
  await f.change({ kind: 'pluginSystem', enabled: true })
  f.reopen()
  expect(f.active()).toMatchObject([{ name: 'docs', url: endpoint }])
  expect(f.listed()).toMatchObject([{ name: 'docs', locked: true, plugin: true }])
  await f.change({ kind: 'plugin', ...target, enabled: false })
  expect(f.active()).toEqual([])
  await f.change({ kind: 'plugin', ...target, enabled: true })
  expect(f.active()).toHaveLength(1)
  await f.change({ kind: 'pluginAction', ...target, action: 'remove' })
  expect(f.active()).toEqual([])
  expect((await f.change()).items).toEqual([])
})
test('changed bytes, cancellation, expired tokens and DNS changes invalidate approval', async () => {
  const f = fixture()
  const approve = async () => ({ kind: 'pluginApprove', token: (await f.change(install)).review!.token }) as const
  const first = await approve()
  f.files.set(file, body + ' ')
  await expect(f.change(first)).rejects.toThrow(SettingsError)
  const second = await approve()
  await f.change({ kind: 'pluginCancel', token: second.token })
  await expect(f.change(second)).rejects.toThrow(SettingsError)
  const third = await approve()
  const now = Date.now
  try {
    Date.now = () => now() + 300001
    await expect(f.change(third)).rejects.toThrow(SettingsError)
  } finally {
    Date.now = now
  }
  const fourth = await approve()
  f.transport.resolve = async () => [{ address: '127.0.0.1', family: 4 }]
  await expect(f.change(fourth)).rejects.toThrow(SettingsError)
  expect((await f.change()).items).toEqual([])
})
test('only GitHub paths and declarative public HTTPS servers are accepted', async () => {
  const f = fixture()
  for (const input of [
    'owner/..',
    'file:///repo',
    'https://github.com@evil.example/a/b',
    'owner/repo#../foo',
    'org/%2e%2e',
    'org/repo#%2f',
  ]) {
    await expect(f.change({ kind: 'pluginInstall', source: { kind: 'git', input } })).rejects.toThrow(SettingsError)
  }
  expect(f.requests).toEqual([])
  for (const config of [
    { command: 'demo' },
    { url: 'https://localhost/' },
    { url: 'https://[::1]/' },
    { url: 'https://127.1/' },
    { url: 'https://example.com/?key=value' },
    { url: 'https://example.com:9000/mcp' },
  ]) {
    f.files.set(file, JSON.stringify({ ...manifest, mcpServers: { docs: config } }))
    await expect(f.change(install)).rejects.toThrow(SettingsError)
  }
  for (const data of [JSON.stringify({ ...manifest, scripts: { install: 'demo' } }), body.padEnd(65537), '{']) {
    f.files.set(file, data)
    await expect(f.change(install)).rejects.toThrow(SettingsError)
  }
  expect((await f.change()).items).toEqual([])
})
test('selected catalog pins the version and digest and must still exist at approval', async () => {
  const f = fixture()
  const catalog = 'sample/catalog'
  const add = { kind: 'pluginCatalogAdd', input: catalog, ref: sha } as const
  const url = raw + catalog + '/' + sha + '/pitter-catalog.json'
  const publish = (contentHash: string) =>
    f.files.set(
      url,
      JSON.stringify({
        catalogVersion: 2,
        owner: 'Sample',
        name: 'Catalog',
        plugins: [
          {
            id: target.id,
            source: { kind: 'git', url: 'https://github.com/sample/docs.git', ref: 'main' },
            releases: [{ version: target.version, commit: sha, contentHash, minimumOrca: '1.0.0', execution: 'data' }],
          },
        ],
      }),
    )
  publish('b'.repeat(64))
  const id = (await f.change(add)).catalogs[0]!.id
  const choose = { kind: 'pluginInstall', source: { kind: 'catalog', pluginKey: target.id, catalog: id } } as const
  await expect(f.change(choose)).rejects.toThrow(SettingsError)
  publish(sha256(body))
  await f.change(add)
  const { review } = await f.change(choose)
  await f.change({ kind: 'pluginCatalogRemove', id })
  await expect(f.change({ kind: 'pluginApprove', token: review!.token })).rejects.toThrow(SettingsError)
  await f.change(add)
  const next = await f.change(choose)
  const result = await f.change({ kind: 'pluginApprove', token: next.review!.token })
  expect(result.items).toMatchObject([target])
  expect(f.requests).not.toContain(head)
})

test('folder links use exactly the displayed pinned directory', async () => {
  const f = fixture()
  const url = 'https://github.com/' + input + '/tree/' + sha + '/'
  const from = (path: string) => f.change({ kind: 'pluginInstall', source: { kind: 'git', input: url + path } })
  for (const path of ['../extra', './docs', 'doc//two', '%2e%2e']) await expect(from(path)).rejects.toThrow()
  f.files.set(raw + input + '/' + sha + '/docs/demo/pitter-plugin.json', body)
  expect((await from('docs/demo')).review?.details[0]).toBe(url + 'docs/demo')
})
test('only the Pitter main catalog can supply official suggestions', async () => {
  const f = fixture()
  for (const [input, ref, official] of [
    ['inho-team/pitter-releases', 'main', true],
    ['inho-team/pitter-releases', 'fork', false],
    ['inho-team/pitter', 'fork', false],
    ['another/pitter', 'main', false],
  ] as const) {
    f.files.set('https://api.github.com/repos/' + input + '/commits/' + ref, sha)
    f.files.set(
      raw + input + '/' + sha + '/pitter-catalog.json',
      JSON.stringify({ name: 'Pitter', owner: 'inho-team', catalogVersion: 2, plugins: [] }),
    )
    expect((await f.change({ kind: 'pluginCatalogAdd', input, ref })).catalogs.at(-1)?.official).toBe(official)
  }
})
/** A catalog as v0.6.9 saved it. Only the former repository was official then. */
const savedCatalog = (repo: string, ref: string) => ({
  entries: [],
  revision: 'b'.repeat(40),
  page: {
    id: sha256(JSON.stringify([repo, ref])),
    name: 'Pitter',
    owner: 'inho-team',
    url: 'https://github.com/' + repo,
    ref,
    official: repo === 'inho-team/pitter' && ref === 'main',
    stale: false,
    fetchedAt: repo === 'inho-team/pitter' ? 1 : 2,
  },
})
test('an official catalog added from its former repository moves to the public one', async () => {
  const f = fixture()
  const now = 'inho-team/pitter-releases'
  f.files.set('https://api.github.com/repos/' + now + '/commits/main', sha)
  f.files.set(
    raw + now + '/' + sha + '/pitter-catalog.json',
    JSON.stringify({ name: 'Pitter', owner: 'inho-team', catalogVersion: 2, plugins: [] }),
  )
  const saved = (ref: string) => savedCatalog('inho-team/pitter', ref)
  f.save('localPlugins.catalogs', [saved('main'), saved('fork')])
  const [main, fork] = (await f.change()).catalogs
  expect(main).toMatchObject({ url: 'https://github.com/' + now, official: true })
  expect(fork).toEqual(saved('fork').page)

  // Refreshing it, or typing the former name, updates the same entry.
  for (const input of [main!.url, 'inho-team/pitter']) {
    const { catalogs } = await f.change({ kind: 'pluginCatalogAdd', input, ref: 'main' })
    expect(catalogs.map((c) => [c.id, c.official])).toEqual([
      [fork!.id, false],
      [main!.id, true],
    ])
  }
  expect(f.requests.filter((url) => /inho-team\/pitter\//.test(url))).toEqual([])
  const left = await f.change({ kind: 'pluginCatalogRemove', id: main!.id })
  expect(left.catalogs.map((c) => c.id)).toEqual([fork!.id])
})
test('catalogs saved from the current address, or from both, show one official catalog', async () => {
  const now = savedCatalog('inho-team/pitter-releases', 'main')
  const former = savedCatalog('inho-team/pitter', 'main')
  const other = savedCatalog('another/pitter', 'main')
  for (const saved of [[now], [former, other, now], [now, other, former]]) {
    const f = fixture()
    f.save('localPlugins.catalogs', saved)
    const { catalogs } = await f.change()
    expect(catalogs.filter((c) => c.id !== other.page.id)).toEqual([{ ...now.page, official: true }])
    expect(catalogs).toHaveLength(saved.includes(other) ? 2 : 1)
    const left = await f.change({ kind: 'pluginCatalogRemove', id: now.page.id })
    expect(left.catalogs).toEqual(saved.includes(other) ? [other.page] : [])
  }
})
