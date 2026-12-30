import { LocalSessions } from '../src/agents/local-session.js'
import { mkdtempSync, rmSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { expect, test, onTestFinished } from 'vitest'
import { HostsService } from '../src/hosts/hosts-service.js'
import { mountHostPreferenceRoutes } from '../src/hosts/settings-routes.js'
import { openStore } from '../src/storage/store.js'
import { serverAdapter } from '../src/orca/adapter.js'

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-settings-'))
  const folder = join(dir, 'project')
  mkdirSync(folder)
  function start() {
    const store = openStore(join(dir, 'db'))
    const hosts = new HostsService(store, serverAdapter({ orcaEnabled: false }, dir), () => {})
    const sessions = new LocalSessions({
      store,
      resolve: () => folder,
      providers: [
        {
          id: 'fixture',
          available: async () => true,
          models: async () => [
            { id: 'tiny', label: 'Tiny', isDefault: true, efforts: [{ value: 'low', label: 'Low' }] },
          ],
          run: async () => {},
        },
      ],
    })
    hosts.localSessions = sessions
    hosts.start()
    const host = hosts.summaries()[0]!.id
    const app = new Hono()
    mountHostPreferenceRoutes(app, hosts)
    const request = async (path: string, body?: unknown, method = body ? 'PATCH' : 'GET', status = 200) => {
      const r = await app.request('/api/v1/hosts/' + host + '/' + path, { method, body: JSON.stringify(body) })
      expect(r.status).toBe(status)
      return r.json()
    }
    return {
      hosts,
      sessions,
      folder: realpathSync(folder),
      host,
      request,
      close() {
        hosts.stop()
        store.close()
      },
    }
  }
  let instance = start()
  onTestFinished(() => {
    instance.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { id } = await instance.hosts.localProjects(instance.host)!.register(folder)
  return {
    ...instance,
    id,
    reopen() {
      instance.close()
      instance = start()
      return instance
    },
  }
}

test('local project and device settings survive a database reopen and update the tree', async () => {
  const { id, request, reopen } = await fixture()
  await request('project-preferences', { id, updates: { displayName: 'Design' } })
  await request('preferences', { notifications: false })
  await request('preferences', { notifications: true, bots: true }, 'PATCH', 400)
  await request('project-preferences', { id: 'unknown', updates: { displayName: 'Wrong' } }, 'PATCH', 400)
  const next = reopen()
  expect(await next.request('project-preferences')).toMatchObject([{ id, values: { displayName: 'Design' } }])
  expect(await next.hosts.tree(next.host)).toMatchObject([{ name: 'Design' }])
  expect(await next.request('preferences')).toMatchObject({ values: { notifications: false } })
})

test('quick commands and cleanup reject stale snapshots without overwriting newer edits', async () => {
  const { request, id, reopen } = await fixture()
  const next = { id: 'one', projectId: id, kind: 'terminal', label: 'Test', text: 'echo test', enter: false }
  await request('quick-commands', { before: null, next })
  await request('quick-commands', { before: null, next }, 'PATCH', 400)
  const before = await request('cleanup-rules')
  const rules = { ...before, merged: { enabled: true } }
  expect(await request('cleanup-rules/preview', { before, rules }, 'POST')).toEqual({ kept: 1, remove: [] })
  await request('cleanup-rules/save', { before, rules }, 'POST')
  await request('cleanup-rules/save', { before, rules }, 'POST', 400)
  const again = reopen()
  expect(await again.request('quick-commands')).toMatchObject({ items: [next] })
  expect(await again.request('cleanup-rules')).toEqual(rules)
})

test('local tools require an unchanged preview and persist MCP scope and plugin settings', async () => {
  const { request, id, reopen } = await fixture()
  const mcp = (action: unknown, status = 200) => request('device-tools', { kind: 'mcpManage', action }, 'PATCH', status)
  const source = JSON.stringify({ mcpServers: { demo: { command: 'demo', args: ['serve'] } } })
  const { preview } = await mcp({ op: 'preview', source })
  await mcp({ op: 'add', source: source.replace('serve', 'changed'), preview: preview.servers }, 400)
  const { items } = await mcp({ op: 'add', source, preview: preview.servers, workspace: id })
  await request('device-tools', { kind: 'agent', id: items[0].id, agent: 'codex', enabled: false })
  await request('device-tools', { kind: 'pluginSystem', enabled: true })
  const again = reopen()
  expect(await again.request('device-tools/plugins')).toMatchObject({ enabled: true })
  expect(await again.request('device-tools/mcp')).toMatchObject({
    items: [{ name: 'demo', agentsOff: ['codex'], scope: { projects: [{ id, enabled: true }] } }],
  })
})

test('local shell rejects unlisted paths and keeps the selected shell', async () => {
  const { request, reopen } = await fixture()
  const info = await request('terminal-shell')
  expect(info.provider).toBe('daemon')
  await request('terminal-shell', { shell: null, posix: { file: '/not-a-shell' } }, 'PATCH', 400)
  if (process.platform === 'win32') return
  const choice = { shell: null, posix: { file: info.posixShells[0] } }
  await request('terminal-shell', choice)
  expect(await reopen().request('terminal-shell')).toMatchObject(choice)
})

test('only installed models and supported permissions can be used to start a chat', async () => {
  const { request, reopen } = await fixture()
  const path = 'launch-preferences'
  const agent = 'fixture'
  await request(path, { kind: 'model', agent, model: 'missing' }, 'PATCH', 400)
  await request(path, { kind: 'model', agent, model: 'tiny' })
  await request(path, { kind: 'effort', agent, effort: 'low' })
  await request(path + '/chat-permissions', { confirmed: true, before: 'ask', mode: 'full-access' }, 'PATCH', 400)
  const next = reopen()
  const input = {
    type: 'agent.create',
    v: 1,
    hostId: next.host,
    worktreeId: 'folder',
    agent,
    text: 'test',
    reqId: 'one',
  } as const
  const id = await next.sessions.create(input)
  expect(next.sessions.list(next.host)).toMatchObject([{ sessionId: id, model: 'tiny', effort: 'low' }])
  await next.request(path, { kind: 'availability', agent, enabled: false })
  expect(await next.sessions.available()).toEqual([])
  expect(await next.sessions.create(input)).toBe(id)
  await expect(next.sessions.create({ ...input, reqId: 'two' })).rejects.toThrow()
  await next.request(path, { kind: 'availability', agent, enabled: true })
  expect(await next.sessions.available()).toEqual([agent])
})

test('local plugin registration requires fresh review and does not execute plugin code', async () => {
  const { folder, request } = await fixture()
  const path = 'device-tools'
  const manifest = join(folder, 'pitter-plugin.json')
  const plugin = {
    id: 'example.docs',
    name: 'Docs',
    version: '1',
    publisher: 'Example',
    mcpServers: { docs: { url: 'https://example.com/mcp' } },
  }
  writeFileSync(manifest, JSON.stringify(plugin))
  const install = { kind: 'pluginInstall', source: { kind: 'local-path', path: folder } }
  const { review } = await request(path, install)
  writeFileSync(manifest, JSON.stringify({ ...plugin, version: '2' }))
  await request(path, { kind: 'pluginApprove', token: review.token }, 'PATCH', 400)
  const next = await request(path, install)
  await request(path, { kind: 'pluginApprove', token: next.review.token })
  await request(path, { kind: 'pluginSystem', enabled: true })
  expect(await request(path + '/mcp')).toMatchObject({ items: [{ name: 'docs', locked: true, plugin: true }] })
  await request(path, { kind: 'plugin', id: plugin.id, version: '2', enabled: false })
  expect(await request(path + '/mcp')).toMatchObject({ items: [] })
})

test('project browser profile must exist and cleanup overrides survive restart', async () => {
  const { id, request, reopen } = await fixture()
  await request('project-preferences', { id, updates: { browserProfileId: 'unknown' } }, 'PATCH', 400)
  await request('project-preferences', { id, updates: { browserProfileId: 'default' } })
  const before = await request('cleanup-rules')
  await request('cleanup-rules/save', { before, rules: before, project: { id, before: null, mode: 'off' } }, 'POST')
  const again = reopen()
  expect(await again.request('project-preferences')).toMatchObject([
    { id, cleanup: { mode: 'off' }, values: { browserProfileId: 'default' } },
  ])
})

test('local MCP never accepts credentials or puts them in an error', async () => {
  const { request } = await fixture()
  for (const location of [
    { url: 'https://example.com/?token=private' },
    { command: 'demo', env: { KEY: 'private' } },
    { url: 'https://example.com/', headers: { Authorization: 'private' } },
  ]) {
    const source = JSON.stringify({ mcpServers: { demo: location } })
    const error = await request('device-tools', { kind: 'mcpManage', action: { op: 'preview', source } }, 'PATCH', 400)
    expect(JSON.stringify(error)).not.toContain('private')
  }
  expect(await request('device-tools/mcp')).toMatchObject({ items: [] })
})
