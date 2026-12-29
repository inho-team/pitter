import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { localLaunch } from '../src/hosts/local-launch.js'
import { providerAccounts, setProviderProfiles, switchCandidates } from '../src/hosts/local-provider-accounts.js'
import { localTools } from '../src/hosts/local-tools.js'
import { linearWorkspace, type TaskSources } from '../src/hosts/local-task-filters.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'

function fixture(sources?: TaskSources) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-filters-')))
  const store = openStore(join(dir, 'db'))
  const projects = new LocalProjects(store, () => {})
  const launch = localLaunch(store)
  const tools = localTools(store, projects, launch, sources)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
    vi.unstubAllEnvs()
  })
  return { dir, projects, store, launch, tools }
}

test('reads only registered Git checkouts, grouping SSH and HTTPS remotes without exposing URLs', async () => {
  const { dir, projects, tools } = fixture()
  vi.stubEnv('HOME', dir)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  const add = async (name: string, remote?: string) => {
    const path = join(dir, name)
    mkdirSync(path)
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: path, env: { HOME: dir, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' } })
    if (remote !== undefined) git('init', '-b', 'main')
    if (remote) git('remote', 'add', 'origin', remote)
    return (await projects.register(path)).id
  }
  const a = await add('One', 'git@github.com:private/demo.git')
  const b = await add('Two', 'https://github.com/Private/demo')
  await add('Hidden', 'https://private@example.test/hidden/demo.git')
  await add('Empty', '')
  await add('Folder')
  const result = await tools.get('taskRepos')
  if (result.page !== 'taskRepos') throw Error()
  expect(result.items).toHaveLength(1)
  expect(result.items[0]?.sources.map((s) => s.id)).toEqual([a, b])
  expect(JSON.stringify(result)).not.toContain('private')
  expect(JSON.stringify(result)).not.toContain(dir)
})

test('prefers local sources, rejects duplicate groups and stale edits, and restores future projects', async () => {
  const rows = [
    { id: 'ssh', name: 'Remote', remote: true, project: 'private' },
    { id: 'local', name: 'Local', remote: false, project: 'private' },
    { id: 'another', name: 'Demo', remote: false, project: 'another' },
  ]
  const { tools } = fixture({ repositories: async () => rows, linear: async () => null })
  const scope = await tools.get('taskRepos')
  if (scope.page !== 'taskRepos') throw Error()
  expect(scope).toMatchObject({ state: 'ready', all: true, selected: ['local', 'another'] })
  const edit = { kind: 'taskSelection', page: 'taskRepos', revision: scope.revision } as const
  for (const selection of [[], ['local', 'local'], ['local', 'ssh'], ['no']])
    await expect(tools.change({ ...edit, selection })).rejects.toThrow()
  const saved = await tools.change({ ...edit, selection: ['ssh'] })
  if (saved.page !== 'taskRepos') throw Error()
  expect(saved).toMatchObject({ selected: ['ssh'], all: false })
  await expect(tools.change({ ...edit, selection: null })).rejects.toThrow()
  rows.splice(
    rows.findIndex((r) => r.id === 'ssh'),
    1,
  )
  const next = await tools.get('taskRepos')
  if (next.page !== 'taskRepos') throw Error()
  expect(next).toMatchObject({ missing: 1, selected: [], all: false })
  await expect(tools.change({ ...edit, revision: saved.revision, selection: null })).rejects.toThrow()
  await expect(tools.change({ ...edit, revision: next.revision, selection: null })).resolves.toMatchObject({
    all: true,
    selected: ['local', 'another'],
  })
})

test('keeps team filters per workspace and fails closed on disconnect or workspace changes', async () => {
  const teams = [
    { id: 'one', name: 'One' },
    { id: 'two', name: 'Two' },
  ]
  let id = 'w1'
  const { tools } = fixture({ repositories: async () => [], linear: async () => (id ? { id, teams } : null) })
  const first = await tools.get('taskTeams')
  if (first.page !== 'taskTeams') throw Error()
  const edit = { kind: 'taskSelection', page: 'taskTeams', revision: first.revision, selection: ['one'] } as const
  const change = () => tools.change({ ...edit, selection: [...edit.selection] })
  id = ''
  expect(await tools.get('taskTeams')).toMatchObject({ state: 'disconnected' })
  await expect(change()).rejects.toThrow()
  id = 'w2'
  await expect(change()).rejects.toThrow()
  id = 'w1'
  await expect(change()).resolves.toMatchObject({ selected: ['one'], missing: 0 })
  id = 'w2'
  expect(await tools.get('taskTeams')).toMatchObject({ all: true, selected: ['one', 'two'] })
  id = 'w1'
  teams.shift()
  expect(await tools.get('taskTeams')).toMatchObject({ all: false, selected: [], missing: 1 })
})

test('paginates only at Linear, never returning partial results or response secrets', async () => {
  const page = (id: string, more: boolean, workspace = 'w') =>
    Response.json({
      data: {
        organization: { id: workspace, name: 'Studio' },
        teams: {
          nodes: [{ id, key: 'DEV', name: 'Demo', url: 'private' }],
          pageInfo: { hasNextPage: more, endCursor: more ? 'cursor' : null },
        },
      },
    })
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(page('one', true))
    .mockResolvedValueOnce(page('two', false))
  const result = await linearWorkspace('fixture', request)
  expect(result?.teams).toEqual(['one', 'two'].map((id) => ({ id, name: 'Studio · Demo · DEV' })))
  expect(request).toHaveBeenLastCalledWith(
    'https://api.linear.app/graphql',
    expect.objectContaining({ redirect: 'error', body: expect.stringContaining('"after":"cursor"') }),
  )
  request.mockResolvedValueOnce(page('one', true)).mockResolvedValueOnce(page('two', false, 'other'))
  await expect(linearWorkspace('fixture', request)).rejects.toThrow()
  request.mockResolvedValueOnce(Response.json({ errors: [{ message: 'private' }] }))
  await expect(linearWorkspace('fixture', request)).rejects.toThrow('Check the item')
  request.mockResolvedValueOnce(new Response('', { status: 401 }))
  expect(await linearWorkspace('fixture', request)).toBeNull()
  expect(await linearWorkspace('', request)).toBeNull()
})

test('keeps managed profiles private and changes switching independently of launch settings', async () => {
  const { store, tools, launch } = fixture()
  const profiles = [
    { id: 'profile1', active: true, label: 'Studio' },
    { id: 'profile2', active: false, label: 'private@example.test' },
    { id: 'profile3', active: false, label: '/private/home' },
  ]
  setProviderProfiles(store, 'codex', profiles)
  setProviderProfiles(store, 'devin', profiles)
  setProviderProfiles(store, 'opencode', profiles)
  setProviderProfiles(store, 'claude', profiles)
  const data = await tools.get('providers')
  if (data.page !== 'providers') throw Error()
  expect(data.items).toHaveLength(12)
  expect(JSON.stringify(data)).not.toMatch(/private|profile[1-3]/)
  const account = data.items.find((i) => i.provider === 'codex' && i.up)!
  const move = { kind: 'moveProvider', id: account.id, version: account.version, direction: 'down' } as const
  setProviderProfiles(store, 'codex', profiles)
  const updated = await tools.change(move)
  if (updated.page !== 'providers') throw Error()
  expect(switchCandidates(store, 'codex')).toEqual(['profile3', 'profile2'])
  await expect(tools.change(move)).rejects.toThrow()
  const last = updated.items.find((i) => i.id === account.id)!
  expect(last.name).toEqual(account.name)
  const pause = { kind: 'pauseProvider', id: last.id, version: last.version, paused: true } as const
  await tools.change(pause)
  await expect(tools.change(pause)).rejects.toThrow()
  expect(switchCandidates(store, 'codex')).toEqual(['profile3'])
  expect(switchCandidates(store, 'claude')).toEqual(['profile2', 'profile3'])
  const devin = data.items.find((i) => i.provider === 'devin')!
  await expect(tools.change({ ...move, id: devin.id, version: devin.version })).rejects.toThrow()
  expect((await launch.get()).agents).toEqual([])
  expect(store.getSetting('localLaunch', null)).toBeNull()
})

test('single CLI profiles still appear until explicit profile registration, and active turns stay active', () => {
  const { store } = fixture()
  const installed = ['codex', 'antigravity', 'opencode', 'devin', 'claude']
  const { items } = providerAccounts(store, installed)
  expect(items.map((i) => i.provider)).toEqual(['claude', 'codex', 'opencode', 'devin'])
  const { id, version } = items[0]!
  expect(
    providerAccounts(store, installed, { kind: 'pauseProvider', id, version, paused: true }).items[0],
  ).toMatchObject({ active: true, paused: true })
  setProviderProfiles(store, 'claude', [])
  expect(providerAccounts(store, installed).items).toHaveLength(3)
})

test('rejects ambiguous profile registration and stale account snapshots without changing other providers', () => {
  const { store } = fixture()
  const active = { id: 'fixtureA', active: true }
  const other = { id: 'fixtureB', active: false }
  setProviderProfiles(store, 'claude', [active, other])
  const { id, version } = providerAccounts(store, []).items[0]!
  expect(() => setProviderProfiles(store, 'claude', [active, active])).toThrow()
  expect(() => setProviderProfiles(store, 'claude', [active, { ...other, active: true }])).toThrow()
  const unexpected = { ...active, home: 'private' }
  expect(() => setProviderProfiles(store, 'claude', [unexpected])).toThrow()
  expect(switchCandidates(store, 'claude')).toEqual(['fixtureB'])
  setProviderProfiles(store, 'claude', [
    { ...active, active: false },
    { ...other, active: true },
  ])
  expect(() => providerAccounts(store, [], { kind: 'pauseProvider', id, version, paused: true })).toThrow()
  expect(switchCandidates(store, 'claude')).toEqual(['fixtureA'])
})
