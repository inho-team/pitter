import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
  renameSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, expect, onTestFinished, vi } from 'vitest'
import { localProjectSettings } from '../src/hosts/local-project-settings.js'
import { accountList, type ProjectServices, type GitHubApi } from '../src/hosts/local-project-github.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { projectPorts } from '../src/projects/project-ports.js'
import { openStore } from '../src/storage/store.js'

const account = { host: 'github.com', user: 'me' }
const upstream = { host: 'github.com', owner: 'org', repo: 'demo' }
const jira = { siteId: 'fixture', id: '1', name: 'Demo', key: 'D' }
async function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-project-settings-')))
  const root = join(dir, 'repo')
  mkdirSync(root)
  const store = openStore(join(dir, 'db'))
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
    vi.unstubAllEnvs()
  })
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Fixture', '-c', 'user.email=f@example.test', ...args],
      { cwd: root, env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1' } },
    )
  git('init', '-b', 'main')
  writeFileSync(join(root, 'tracked'), 'initial')
  git('add', 'tracked')
  git('commit', '-m', 'initial')
  git('remote', 'add', 'origin', 'git@github.com:me/demo.git')
  git('remote', 'add', 'upstream', 'https://github.com/org/demo.git')
  const projects = new LocalProjects(store, () => {})
  const { id, worktree } = await projects.register(root)
  const updates: unknown[] = []
  const state = {
    ahead: 0,
    behind: 2,
    origin: 'a'.repeat(40),
    upstream: 'b'.repeat(40),
    moved: false,
    source: 'keyring' as 'env' | 'keyring',
  }
  const api: GitHubApi = async (path, update) => {
    if (update) {
      updates.push({ path, update })
      return { object: { sha: update.sha } }
    }
    if (path === 'repos/me/demo')
      return { full_name: 'me/demo', fork: true, parent: { full_name: 'org/demo' }, has_issues: false }
    if (path === 'repos/org/demo') return { full_name: 'org/demo', fork: false, default_branch: 'main' }
    if (path === 'repos/me/demo/git/ref/heads/main') return { object: { sha: state.origin } }
    if (path === 'repos/org/demo/git/ref/heads/main') return { object: { sha: state.upstream } }
    if (path === 'repos/me/demo/compare/' + state.origin + '...' + state.upstream) {
      if (state.moved) state.origin = 'c'.repeat(40)
      return { behind_by: state.ahead, ahead_by: state.behind }
    }
    throw new Error('Unexpected request')
  }
  const services: ProjectServices = {
    accounts: async () => ({ capability: 'supported', items: [{ ...account, active: false, source: state.source }] }),
    connect: async (host, selected) => {
      expect(host).toBe('github.com')
      expect(selected).toEqual(store.getSetting('localBindings.' + id, { ghAccount: selected }).ghAccount)
      return api
    },
    jira: async () => ({ connected: true, items: [jira] }),
  }
  const sessions = {
    available: async () => ['fixture'],
    models: async () => [{ id: 'small', label: 'Small', isDefault: true, efforts: [{ value: 'low', label: 'Low' }] }],
  }
  const settings = localProjectSettings(store, projects, sessions, services)
  const create = () => projects.create({ repoId: id, baseBranch: 'main', name: 'feature', requestId: randomUUID() })
  return { store, git, id, root, worktree, dir, projects, settings, state, updates, create }
}

test('binds a verified account and Jira project only with the current selection and explicit confirmation', async () => {
  const { settings, id, state } = await fixture()
  expect(await settings.integrations({ id })).toMatchObject({ upstream, issueSource: upstream, ghAccount: null })
  const bind = { id, key: 'ghAccount', confirmed: true, previous: null, value: account } as const
  state.source = 'env'
  await expect(settings.changeBinding(bind)).rejects.toThrow()
  state.source = 'keyring'
  await settings.changeBinding(bind)
  await expect(settings.changeBinding(bind)).rejects.toThrow()
  await settings.changeBinding({ id, key: 'defaultJiraProject', confirmed: true, previous: null, value: jira })
  await settings.change({ id, updates: { issueSourcePreference: 'origin' } })
  expect(await settings.integrations({ id })).toMatchObject({
    issueSource: { owner: 'me' },
    ghAccount: account,
    defaultJiraProject: jira,
  })
  expect(
    accountList({
      hosts: {
        'github.com': [{ host: 'github.com', state: 'success', tokenSource: 'keyring', login: 'me', active: true }],
      },
    }).items,
  ).toEqual([{ ...account, source: 'keyring', active: true }])
}, 15000)

test('syncs only a verified unchanged fast-forward after checking the approved upstream', async () => {
  const { settings, id, state, updates, git } = await fixture()
  const request = { id, upstream, confirmed: true } as const
  expect(await settings.syncFork({ ...request, upstream: { ...upstream, owner: 'other' } })).toMatchObject({
    reason: 'upstream-mismatch',
  })
  git('remote', 'set-url', '--push', 'origin', 'git@github.com:other/demo.git')
  expect(await settings.syncFork(request)).toMatchObject({ reason: 'missing-origin' })
  git('remote', 'set-url', '--push', 'origin', 'git@github.com:me/demo.git')
  state.ahead = 1
  expect(await settings.syncFork(request)).toMatchObject({ reason: 'diverged' })
  state.ahead = 0
  state.moved = true
  await expect(settings.syncFork(request)).rejects.toThrow()
  expect(updates).toEqual([])
  state.moved = false
  expect(await settings.syncFork(request)).toMatchObject({ status: 'synced', branchName: 'main', behind: 2 })
  expect(updates).toEqual([
    { path: 'repos/me/demo/git/refs/heads/main', update: { sha: state.upstream, force: false } },
  ])
}, 20000)

test('copies approved regular files privately under the chosen parent without overwriting tracked files', async () => {
  const { settings, id, root, dir, projects, create } = await fixture()
  const parent = join(dir, 'work')
  mkdirSync(parent)
  mkdirSync(join(root, 'private'))
  writeFileSync(join(root, 'private', 'config'), 'secret')
  await settings.change({ id, updates: { worktreeBasePath: parent } })
  const change = (next: string[], previousLinks: string[]) =>
    settings.change({ id, updates: { symlinkPaths: next }, previousLinks })
  await change(['tracked'], [])
  await expect(create()).rejects.toThrow()
  await expect(change(['private'], [])).rejects.toThrow()
  await change(['private'], ['tracked'])
  const { worktreeId } = await create()
  const checkout = await projects.root(worktreeId)
  expect(checkout.startsWith(join(parent, 'pitter-'))).toBe(true)
  expect(readFileSync(join(checkout, 'private', 'config'), 'utf8')).toBe('secret')
  writeFileSync(join(checkout, 'private', 'config'), 'changed')
  expect(readFileSync(join(root, 'private', 'config'), 'utf8')).toBe('secret')
}, 15000)

test.skipIf(process.platform === 'win32')(
  'rejects folder substitution, traversal, nested symlinks and unapproved imported paths',
  async () => {
    const { settings, id, root, dir, store, create } = await fixture()
    const parent = join(dir, 'work')
    mkdirSync(parent)
    const choose = (worktreeBasePath: string) => settings.change({ id, updates: { worktreeBasePath } })
    await expect(choose('../work')).rejects.toThrow()
    await choose(parent)
    renameSync(parent, parent + '-old')
    mkdirSync(parent)
    await expect(create()).rejects.toThrow()
    await choose('')
    mkdirSync(join(root, 'private'))
    symlinkSync(parent, join(root, 'private', 'link'))
    await expect(choose('private/link')).rejects.toThrow()
    await settings.change({ id, updates: { symlinkPaths: ['private'] }, previousLinks: [] })
    await expect(create()).rejects.toThrow()
    store.setSetting('localProject.' + id, { worktreeBasePath: parent })
    await expect(create()).rejects.toThrow()
  },
  15000,
)

test.skipIf(process.platform === 'win32')(
  'formats matching input only with the saved arguments and original executable',
  async () => {
    const { settings, id, dir, worktree, projects } = await fixture()
    const tool = join(dir, 'prettier')
    writeFileSync(tool, '#!/bin/sh\ncat\n', { mode: 0o700 })
    vi.stubEnv('PATH', dir + delimiter + process.env.PATH)
    const { files } = projectPorts(projects)
    const set = (command: string) =>
      settings.change({ id, updates: { editorFormatter: { command, include: ['**/*.ts'] } } })
    await expect(set('prettier --plugin untrusted')).rejects.toThrow()
    await set('prettier --stdin-filepath "${file}"')
    const run = (path: string) => files.format(worktree, { path, content: 'text' })
    expect(await run('note.txt')).toEqual({ kind: 'skipped' })
    expect(await run('note.ts')).toEqual({ kind: 'formatted', text: 'text' })
    writeFileSync(tool, '#!/bin/sh\nexit 1\n')
    await expect(run('note.ts')).rejects.toThrow()
  },
  15000,
)

test('limits model overrides to the live catalog and rejects stale changes', async () => {
  const { settings, id, store } = await fixture()
  store.setSetting('localLaunch', {
    defaultAgent: 'fixture',
    agents: [{ id: 'fixture', model: 'small', enabled: true }],
  })
  expect(await settings.gitDefaults({ action: 'fixChecks' })).toMatchObject({
    fields: { agentId: 'fixture' },
    permission: 'ask',
    model: 'small',
  })
  const query = { id, action: 'commitMessage' } as const
  const { revision } = await settings.action(query)
  const edit = {
    ...query,
    revision,
    confirmed: true,
    fields: { agentId: 'fixture' },
    model: { id: 'small', effort: 'low' },
  } as const
  await expect(settings.changeAction({ ...edit, model: { id: 'unknown' } })).rejects.toThrow()
  expect(await settings.changeAction(edit)).toMatchObject({
    catalog: { current: 'small', models: [{ effort: 'low' }] },
  })
  await expect(settings.changeAction(edit)).rejects.toThrow()
}, 15000)

test.skipIf(process.platform === 'win32')(
  'review requests use the bound login and fail closed if its identity changes',
  async () => {
    const { settings, id, dir, worktree, projects } = await fixture()
    const tool = join(dir, 'gh')
    writeFileSync(
      tool,
      `#!/bin/sh
case "$*" in
  "auth status --json hosts") echo '{"hosts":{"github.com":[{"host":"github.com","state":"success","tokenSource":"keyring","login":"me","active":false}]}}';;
  "auth token --hostname github.com --user me") test -z "$GH_TOKEN" || exit 1; echo selected;;
  "api --hostname github.com user") test "$GH_TOKEN" = selected || exit 1; printf '{"login":"%s"}' "$FIXTURE_USER";;
  "api --hostname github.com repos/me/demo") test "$GH_TOKEN" = selected || exit 1; echo '{"default_branch":"main"}';;
  "api --hostname github.com repos/me/demo/pulls?"*) test "$GH_TOKEN" = selected || exit 1; echo '[]';;
  *) exit 1;;
esac
`,
      { mode: 0o700 },
    )
    vi.stubEnv('PATH', dir + delimiter + process.env.PATH)
    vi.stubEnv('GH_TOKEN', 'other')
    vi.stubEnv('FIXTURE_USER', 'me')
    await settings.changeBinding({ id, key: 'ghAccount', confirmed: true, previous: null, value: account })
    const ports = projectPorts(projects)
    const status = () =>
      ports.reviews.status(worktree, {
        branch: 'main',
        head: 'a'.repeat(40),
        hasUpstream: false,
        ahead: 0,
        behind: 0,
        changes: [],
        operation: 'none',
      })
    expect(await status()).toMatchObject({ lookup: 'not_found', base: 'main' })
    vi.stubEnv('FIXTURE_USER', 'other')
    expect(await status()).toMatchObject({ lookup: 'unavailable', block: 'auth_required' })
    expect(process.env.GH_TOKEN).toBe('other')
  },
)

test('validates group and parent links, persists visibility and notifies only on changes', async () => {
  const { dir, store, id, worktree, settings } = await fixture()
  const hidden = vi.fn()
  const projects = new LocalProjects(store, () => {}, hidden)
  const folder = join(dir, 'second')
  mkdirSync(folder)
  const second = await projects.register(folder)
  projects.setGroups([{ id: 'g', name: 'Work' }])
  projects.setGroup(id, 'g')
  projects.setParent(second.worktree, worktree)
  expect(() => projects.setParent(worktree, second.worktree)).toThrow()
  expect(() => projects.setGroups([{ id: 'g', name: 'Work', parentId: 'g' }])).toThrow()
  expect((await settings.list()).find((r) => r.id === id)).toMatchObject({ groupId: 'g', groupName: 'Work' })
  projects.setHidden(id, true)
  projects.setHidden(id, true)
  expect(hidden).toHaveBeenCalledTimes(1)
  const again = new LocalProjects(store, () => {})
  expect(again.isHidden(worktree)).toBe(true)
  expect((await again.tree())[0]?.worktrees[0]).not.toHaveProperty('parentId')
  expect((await settings.list()).map((r) => r.id)).toEqual([second.id])
  again.setHidden(id, false)
  expect((await again.tree())[1]?.worktrees[0]).toMatchObject({ parentId: worktree })
})
