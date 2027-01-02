import { startTestServer } from './helpers.js'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, onTestFinished, vi } from 'vitest'
import { LocalProjects } from '../src/projects/local-projects.js'
import { localCheck } from '../src/projects/local-removal.js'
import { openStore } from '../src/storage/store.js'

function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'project fixture ')))
  const path = join(dir, 'new project')
  mkdirSync(path)
  const store = openStore(join(dir, 'storage'))
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const changed = vi.fn()
  return { dir, path, store, changed, projects: new LocalProjects(store, changed) }
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
async function repo() {
  const fixtureData = fixture()
  const { path, projects } = fixtureData
  git(path, 'init', '-b', 'main')
  writeFileSync(join(path, 'doc'), 'original')
  writeFileSync(join(path, '.gitignore'), 'private\n')
  git(path, 'add', '.')
  git(path, '-c', 'user.name=Tester', '-c', 'user.email=me@example.com', 'commit', '-m', 'initial')
  writeFileSync(join(path, 'doc'), 'draft')
  const { id } = await projects.register(path)
  const input = { repoId: id, baseBranch: 'main', name: 'topic/one', requestId: randomUUID() }
  return { ...fixtureData, id, input }
}

test('approved folders survive restart but a replacement directory or junction never inherits approval', async () => {
  const { dir, path, store, projects } = fixture()
  const alias = join(dir, 'shortcut')
  symlinkSync(path, alias, 'junction')
  const added = await projects.register(alias)
  expect(await projects.register(path)).toEqual(added)
  const loaded = new LocalProjects(store, () => {})
  expect(await loaded.tree()).toMatchObject([{ name: 'new project', folderOnly: true }])
  await expect(loaded.root(added.worktree, true)).rejects.toThrow()
  await expect(loaded.root('../secret')).rejects.toThrow()
  renameSync(path, path + ' old')
  mkdirSync(path)
  await expect(loaded.root(added.worktree)).rejects.toThrow()
  rmSync(path, { recursive: true })
  symlinkSync(path + ' old', path, 'junction')
  await expect(loaded.root(added.worktree)).rejects.toThrow()
  expect(await loaded.tree()).toEqual([])
})

test('create and replay a sibling while preserving edits, without granting unrelated linked folders', async () => {
  const { projects, path, dir, input, id } = await repo()
  const sibling = join(dir, 'other checkout')
  git(path, 'worktree', 'add', '-b', 'other', sibling)
  expect((await projects.list()).worktrees).toHaveLength(1)
  expect((await projects.register(sibling)).id).toBe(id)
  const added = await projects.create(input)
  expect(await projects.create({ ...input, replay: true })).toEqual(added)
  expect((await projects.list()).worktrees).toHaveLength(3)
  const child = await projects.root(added.worktreeId, true)
  expect(readFileSync(join(child, 'doc'), 'utf8')).toBe('original')
  expect(readFileSync(join(path, 'doc'), 'utf8')).toBe('draft')
  expect(git(path, 'branch', '--show-current')).toBe('main')
  await expect(projects.create({ ...input, name: 'other' })).rejects.toThrow()
  await expect(projects.create({ ...input, name: '--help', requestId: randomUUID() })).rejects.toThrow()
  await expect(projects.create({ ...input, name: '../../x', requestId: randomUUID() })).rejects.toThrow()
  expect(existsSync(join(dir, 'x'))).toBe(false)
})
test('refuses dirty, ignored, locked, detached, pinned and in-use folders', async () => {
  const { projects, input, path } = await repo()
  const { worktreeId: id } = await projects.create(input)
  const child = await projects.root(id)
  const safe = async () => (await localCheck(projects, id, false)).safe
  expect(await safe()).toBe(true)
  expect((await localCheck(projects, id, true)).safe).toBe(false)
  const fd = openSync(join(child, 'doc'), 'r')
  try {
    expect(await safe()).toBe(false)
  } finally {
    closeSync(fd)
  }
  projects.pin(id, true)
  expect(await safe()).toBe(false)
  projects.pin(id, false)
  for (const f of ['local', 'private']) {
    writeFileSync(join(child, f), 'keep')
    expect(await safe()).toBe(false)
    rmSync(join(child, f))
  }
  git(child, 'update-index', '--assume-unchanged', 'doc')
  writeFileSync(join(child, 'doc'), 'not visible in status')
  expect(git(child, 'status', '--porcelain')).toBe('')
  expect(await safe()).toBe(false)
  git(child, 'update-index', '--no-assume-unchanged', 'doc')
  writeFileSync(join(child, 'doc'), 'original')
  git(path, 'worktree', 'lock', child)
  expect(await safe()).toBe(false)
  git(path, 'worktree', 'unlock', child)
  git(child, 'checkout', '--detach')
  expect(await safe()).toBe(false)
}, 90000)
test('only an explicitly approved matching setup revision can run in a new checkout', async () => {
  const { projects, input, id, path } = await repo()
  const hooks = projects.hooks
  const state = hooks.read(id)
  hooks.save({ ...state, id, confirmed: true, fields: { ...state.fields, setup: 'echo ready > ready.txt' } })
  const { revision, approvedSetupHash } = hooks.preview({ id, baseBranch: 'main' })
  const approved = { ...input, setup: { decision: 'run' as const, revision, approvedSetupHash } }
  expect(() => hooks.approved({ ...approved, baseBranch: 'other' })).toThrow()
  const created = await projects.create(approved, hooks.approved(approved))
  expect(existsSync(join(path, 'ready.txt'))).toBe(false)
  expect(readFileSync(join(await projects.root(created.worktreeId), 'ready.txt'), 'utf8').trim()).toBe('ready')
})

test('screen registration needs host approval and removal leaves the folder and its files alone', async () => {
  const { path, dir } = fixture()
  const approveLocalProject = vi.fn(async () => false)
  const { server, auth } = await startTestServer({ dataDir: join(dir, 'app'), approveLocalProject })
  onTestFinished(() => server.close())
  const hosts = (await (await fetch(server.url + '/api/v1/hosts', { headers: auth })).json()) as { id: string }[]
  const url = server.url + '/api/v1/hosts/' + hosts[0]!.id + '/project-hub'
  const headers = { ...auth, 'content-type': 'application/json' }
  const add = () => fetch(url, { headers, method: 'POST', body: JSON.stringify({ path }) })
  expect((await add()).ok).toBe(false)
  expect(approveLocalProject).toHaveBeenCalledWith(path)
  approveLocalProject.mockResolvedValue(true)
  const { id } = (await (await add()).json()) as { id: string }
  const list = async () => (await fetch(url, { headers })).json()
  expect(await list()).toMatchObject({ projects: [{ id, name: 'new project' }] })
  writeFileSync(join(path, 'note'), 'keep')
  expect((await fetch(url + '/' + id, { headers, method: 'DELETE' })).ok).toBe(true)
  expect(await list()).toMatchObject({ projects: [] })
  expect(readFileSync(join(path, 'note'), 'utf8')).toBe('keep')
})

test('the local CLI requires desktop approval to register a folder and edit a sibling through the screen API', async () => {
  const { path, dir, input } = await repo()
  const dataDir = join(dir, 'app')
  const approveLocalProject = vi.fn(async () => false)
  const { server, auth } = await startTestServer({ dataDir, approveLocalProject })
  onTestFinished(() => server.close())
  const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }
  const add = (authorization: string) =>
    fetch(server.url + '/cli/v1/git/projects', {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ path }),
    })
  expect((await add(auth.authorization)).status).toBe(401)
  expect(approveLocalProject).not.toHaveBeenCalled()
  expect((await add('Bearer ' + token)).status).toBe(403)
  expect(approveLocalProject).toHaveBeenCalledWith(path)
  const hosts = (await (await fetch(server.url + '/api/v1/hosts', { headers: auth })).json()) as { id: string }[]
  const base = server.url + '/api/v1/hosts/' + hosts[0]!.id
  const api = async (route: string, body?: object) => {
    const r = await fetch(base + route, {
      headers: { ...auth, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
    const data = await r.json()
    expect(r.ok, JSON.stringify(data)).toBe(true)
    return data
  }
  expect(await api('/tree')).toEqual([])
  approveLocalProject.mockResolvedValue(true)
  expect(await (await add('Bearer ' + token)).json()).toMatchObject({ id: input.repoId })
  await server.openLocalProject!(path)
  expect(await api('/tree')).toMatchObject([{ name: 'new project', worktrees: [{ branch: 'main' }] }])
  const [registered] = (await api('/tree')) as [{ worktrees: [{ id: string }] }]
  writeFileSync(join(dir, 'outside'), 'private content')
  linkSync(join(dir, 'outside'), join(path, 'linked'))
  for (const route of ['/files/read', '/git/diff']) {
    const response = await fetch(
      base + route + '?path=linked&worktree=' + encodeURIComponent(registered.worktrees[0].id),
      {
        headers: auth,
      },
    )
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'forbidden' })
  }
  const { worktreeId: worktree } = (await api('/worktrees', input)) as { worktreeId: string }
  const q = '?worktree=' + encodeURIComponent(worktree) + '&path=doc'
  const { version } = (await api('/files/read' + q)) as { version: string }
  expect(version).toBeTruthy()
  expect(await api('/files/write', { worktree, path: 'doc', version, content: 'edited' })).toMatchObject({
    state: 'saved',
  })
  expect(await api('/git/diff' + q)).toMatchObject({ original: 'original', modified: 'edited' })
  const dirty = (await api('/worktrees/removal?worktree=' + encodeURIComponent(worktree))) as { token: string }
  const remove = async (token: string) =>
    fetch(base + '/worktrees/remove', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ worktree, token, force: false, deleteBranch: false }),
    })
  expect((await remove(dirty.token)).status).toBe(409)
  const current = (await api('/files/read' + q)) as { version: string }
  await api('/files/write', { worktree, path: 'doc', version: current.version, content: 'original' })
  const clean = (await api('/worktrees/removal?worktree=' + encodeURIComponent(worktree))) as { token: string }
  expect(await (await remove(clean.token)).json()).toMatchObject({ state: 'removed', branch: 'kept' })
  expect(await api('/tree')).toMatchObject([{ worktrees: [{ branch: 'main' }] }])
  expect(git(path, 'branch', '--show-current')).toBe('main')
  expect(readFileSync(join(path, 'doc'), 'utf8')).toBe('draft')
}, 90000)
