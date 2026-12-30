import { OrcaRpcError } from '../src/orca/client.js'
import type { DiscardableChange, GitChange } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

const A = 'a'.repeat(40)
const WT = 'repo::/p/krill wt#1'

async function rig(over: Parameters<typeof startTestServer>[0] = {}) {
  const t = await startTestServer({
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [WT, 'wt-1'].map((id) => ({
        id,
        repoId: 'repo-1',
        branch: 'main',
        path: '/p/krill',
        isMain: id === 'wt-1',
      })),
    }),
    ...over,
  })
  close = t.server.close
  const add = await fetch(`${t.server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }),
  })
  const host = (await add.json()) as { id: string }
  const base = `${t.server.url}/api/v1/hosts/${host.id}`
  const get = (path: string) => fetch(`${base}${path}`, { headers: t.auth })
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { ...t.auth, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { ...t, get, post }
}

test('git status passes the decoded worktree id to orca', async () => {
  const { get, fake } = await rig()
  const r = await get(`/git/status?worktree=${encodeURIComponent(WT)}`)
  expect(r.status).toBe(200)
  expect(await r.json()).toMatchObject({ branch: 'main', changes: [] })
  expect(fake.agentCalls).toContainEqual({ method: 'git.status', args: [WT] })
})

test('missing worktree is a bad request', async () => {
  const { get } = await rig()
  const r = await get('/git/status')
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'bad_request' })
})

test('history, branches, diff and files go to orca with their options', async () => {
  const { get, fake } = await rig()
  const w = encodeURIComponent(WT)
  expect((await get(`/git/history?worktree=${w}&limit=30&all=1`)).status).toBe(200)
  expect((await get(`/git/branches?worktree=${w}`)).status).toBe(200)
  expect((await get(`/git/diff?worktree=${w}&path=${encodeURIComponent('docs/한글 #1.md')}&staged=1`)).status).toBe(200)
  expect((await get(`/files/list?worktree=${w}&path=docs`)).status).toBe(200)
  expect((await get(`/files/read?worktree=${w}&path=${encodeURIComponent('a b.md')}`)).status).toBe(200)
  expect(fake.agentCalls.filter((c) => c.method.startsWith('git.') || c.method.startsWith('files.'))).toEqual([
    { method: 'git.history', args: [WT, { limit: 30, all: true }] },
    { method: 'git.branches', args: [WT] },
    { method: 'git.diff', args: [WT, 'docs/한글 #1.md', true] },
    { method: 'files.list', args: [WT, 'docs'] },
    { method: 'files.read', args: [WT, 'a b.md'] },
  ])
})

test('rejects invalid Git paths before calling orca', async () => {
  const { get, post, fake } = await rig()
  const worktree = 'wt-1'
  const at = `worktree=${worktree}&mergeBase=${A}&head=${'b'.repeat(40)}`
  for (const path of [
    '',
    '../a',
    '..\\a',
    '.git/config',
    '/abs',
    'C:\\a',
    'a\0b',
    'src\\..\\a',
    '.GiT/config',
    'a'.repeat(4097),
  ]) {
    const encoded = encodeURIComponent(path)
    expect((await get(`/git/diff?worktree=${worktree}&path=${encoded}`)).status).toBe(400)
    expect((await get(`/git/compare/diff?${at}&path=${encoded}`)).status).toBe(400)
    expect((await get(`/git/compare/diff?${at}&path=a&oldPath=${encoded}`)).status).toBe(400)
    const paths = ['src/main.ts', path]
    for (const op of ['stage', 'unstage']) {
      expect((await post('/git/action', { worktree, action: { op, paths } })).status).toBe(400)
    }
    expect((await post('/git/ignored', { worktree, paths })).status).toBe(400)
    const files = paths.map((path) => ({ path, area: 'staged', token: 't' }))
    expect((await post('/git/discard', { worktree, files })).status).toBe(400)
  }
  expect(fake.agentCalls.filter((c) => c.method.startsWith('git.'))).toEqual([])
})

test('stage and unstage preserve relative paths', async () => {
  const { post, fake } = await rig()
  const paths = ['docs/new file.md', 'src/index.ts']
  for (const op of ['stage', 'unstage']) {
    const action = { op, paths }
    expect((await post('/git/action', { worktree: WT, action })).status).toBe(200)
    expect(fake.agentCalls).toContainEqual({ method: 'git.act', args: [WT, action] })
  }
})

test('valid action reaches orca and returns its result', async () => {
  const { post, fake } = await rig()
  const r = await post('/git/action', { worktree: WT, action: { op: 'revert', commitId: A } })
  expect(r.status).toBe(200)
  expect(await r.json()).toEqual({ ok: true })
  expect(fake.agentCalls).toContainEqual({ method: 'git.act', args: [WT, { op: 'revert', commitId: A }] })
})

test('invalid action is a bad request and does not reach orca', async () => {
  const { post, fake } = await rig()
  const r = await post('/git/action', { worktree: WT, action: { op: 'reset', mode: 'hard' } })
  expect(r.status).toBe(400)
  const r2 = await post('/git/action', { worktree: WT, action: { op: 'commit', message: '   ' } })
  expect(r2.status).toBe(400)
  expect(fake.agentCalls.some((c) => c.method === 'git.act')).toBe(false)
})

test('orca refusal comes back as orca_error with the method', async () => {
  const { post } = await rig({
    git: {
      ...(await import('./fake-orca.js')).fakeOrca().deps.git,
      act: async () => {
        throw new OrcaRpcError('git.switchBranch', 'runtime_error', 'Commit or discard 2 changed files')
      },
    },
  })
  const r = await post('/git/action', { worktree: WT, action: { op: 'switch', name: 'main', kind: 'local' } })
  expect(r.status).toBe(502)
  expect(await r.json()).toMatchObject({ code: 'orca_error', orcaMethod: 'git.switchBranch' })
})

test('unknown host is 404', async () => {
  const { server, auth } = await rig()
  const r = await fetch(`${server.url}/api/v1/hosts/nope/git/status?worktree=x`, { headers: auth })
  expect(r.status).toBe(404)
})

test('compare uses the chosen base, else the repository default', async () => {
  const { get, fake } = await rig({ defaultBaseRef: async () => 'develop' })
  expect(await (await get('/git/compare?worktree=wt-1')).json()).toMatchObject({ state: 'ready', base: 'develop' })
  expect(await (await get('/git/compare?worktree=wt-1&base=origin%2Fmain')).json()).toMatchObject({
    base: 'origin/main',
  })
  expect(fake.agentCalls.filter((c) => c.method === 'git.compare').map((c) => c.args[1])).toEqual([
    'develop',
    'origin/main',
  ])
})

test('compare asks for a base when the repository has no default', async () => {
  const { get, fake } = await rig({ defaultBaseRef: async () => null })
  expect(await (await get('/git/compare?worktree=wt-1')).json()).toEqual({
    state: 'blocked',
    base: null,
    reason: 'no-base',
  })
  expect(fake.agentCalls.some((c) => c.method === 'git.compare')).toBe(false)
})

test('returns only the ignored paths and refuses an empty list', async () => {
  const { post, fake } = await rig()
  const r = await post('/git/ignored', { worktree: 'wt-1', paths: ['src', 'dist'] })
  expect(await r.json()).toEqual({ paths: ['dist'] })
  expect(fake.agentCalls).toContainEqual({ method: 'git.ignored', args: ['wt-1', ['src', 'dist']] })
  expect((await post('/git/ignored', { worktree: 'wt-1', paths: [] })).status).toBe(400)
})

test('compare diff opens a file only at full commit ids', async () => {
  const { get, fake } = await rig()
  const at = `mergeBase=${A}&head=${'b'.repeat(40)}`
  expect((await get(`/git/compare/diff?worktree=wt-1&path=b.md&oldPath=a.md&${at}`)).status).toBe(200)
  expect(fake.agentCalls).toContainEqual({
    method: 'git.compareDiff',
    args: ['wt-1', { path: 'b.md', oldPath: 'a.md', mergeBase: A, head: 'b'.repeat(40) }],
  })
  expect((await get(`/git/compare/diff?worktree=wt-1&path=b.md&${at}`)).status).toBe(200)
  expect(fake.agentCalls).toContainEqual({
    method: 'git.compareDiff',
    args: ['wt-1', { path: 'b.md', mergeBase: A, head: 'b'.repeat(40) }],
  })
  expect((await get('/git/compare/diff?worktree=wt-1&path=b.md&mergeBase=main&head=HEAD')).status).toBe(400)
})

test('discards only changes that are still as they were checked, and passes the old path of a renamed file too', async () => {
  const changes: GitChange[] = [
    { path: 'a.md', status: 'M', area: 'unstaged', added: 1 },
    { path: 'a.md', status: 'M', area: 'staged', added: 1 },
    { path: 'new.md', oldPath: 'old.md', status: 'R', area: 'staged' },
    { path: 'x.md', status: 'M', area: 'unstaged', conflict: ['resolved'] },
  ]
  const { get, post, fake } = await rig()
  let modified = 'one'
  fake.deps.git.status = async () => ({
    branch: 'main',
    head: A,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    operation: 'unknown',
    changes,
  })
  fake.deps.git.diff = async () => ({ kind: 'text', original: '', modified })
  const read = async () =>
    ((await (await get(`/git/discard?worktree=${encodeURIComponent(WT)}`)).json()) as { files: DiscardableChange[] })
      .files
  const pick = (files: DiscardableChange[]) => files.map(({ path, area, token }) => ({ path, area, token }))
  const seen = await read()
  expect(seen.map((f) => f.path)).toEqual(['a.md', 'a.md', 'new.md'])

  // When only the content changed, with the same line count and status, it is not discarded.
  modified = 'two'
  const late = await post('/git/discard', { worktree: WT, files: pick(seen) })
  expect(await late.json()).toMatchObject({ state: 'changed', files: [{ path: 'a.md' }, {}, {}] })
  expect(fake.agentCalls.filter((c) => c.method === 'git.discard')).toEqual([])

  const done = await post('/git/discard', { worktree: WT, files: pick(await read()) })
  expect(await done.json()).toEqual({ state: 'discarded', kept: [] })
  expect(fake.agentCalls.find((c) => c.method === 'git.discard')!.args).toEqual([
    WT,
    { paths: ['a.md'], stagedPaths: ['a.md', 'new.md', 'old.md'] },
  ])
  expect((await post('/git/discard', { worktree: WT, files: [] })).status).toBe(400)
})

test('a file with conflict markers left, or one that could not be read, is not marked resolved without confirmation', async () => {
  const { post, fake } = await rig()
  const read = (content: string, over: object = {}) => {
    fake.deps.files.read = async (_c, _w, path) => ({ path, content, truncated: false, size: 1, ...over })
  }
  const resolve = async (a: object = {}) =>
    (await post('/git/resolve', { worktree: WT, path: 'a.md', fix: 'resolved', force: false, ...a })).json()
  const sent = () => fake.agentCalls.filter((c) => c.method === 'git.resolve').map((c) => c.args)
  read('a\r\n<<<<<<< HEAD\r\nb\r\n')
  expect(await resolve()).toEqual({ state: 'markers' })
  read('b\n>>>>>>> 83fb63d\n')
  expect(await resolve()).toEqual({ state: 'markers' })
  read('', { binary: true })
  expect(await resolve()).toEqual({ state: 'unchecked' })
  read('x', { truncated: true })
  expect(await resolve()).toEqual({ state: 'unchecked' })
  expect(sent()).toEqual([])
  // A heading underline is not a conflict marker.
  read('Title\n=======\n<<<<<<<< x\n')
  expect(await resolve()).toEqual({ state: 'resolved' })
  read('<<<<<<< HEAD\n')
  expect(await resolve({ force: true })).toEqual({ state: 'resolved' })
  expect(await resolve({ fix: 'delete' })).toEqual({ state: 'resolved' })
  expect(sent()).toEqual([
    [WT, 'a.md', 'resolved'],
    [WT, 'a.md', 'resolved'],
    [WT, 'a.md', 'delete'],
  ])
  expect((await post('/git/resolve', { worktree: WT, path: '../a', fix: 'keep', force: false })).status).toBe(400)
})

test('git blame validates paths and optional HEAD markers', async () => {
  const { get } = await rig()
  const path = '/git/blame?worktree=' + encodeURIComponent(WT) + '&path='
  expect(await (await get(path + 'x&knownHeadOid=' + A + '%2Bshallow')).json()).toEqual({ kind: 'unavailable' })
  for (const bad of ['../file', '.git/config', 'x&knownHeadOid=bad', ''])
    expect((await get(path + bad)).status).toBe(400)
})

test('a request for a commit draft needs confirmation and cannot override the settings or the command', async () => {
  const { post } = await rig()
  const path = '/git/commit-draft'
  for (const extra of [{ confirmed: false }, { agentCmdOverrides: {} }, { sourceControlAi: {} }, { worktree: '' }])
    expect((await post(path, { worktree: WT, confirmed: true, ...extra })).status).toBe(400)
  const r = await post(path, { worktree: WT, confirmed: true })
  expect(r.headers.get('cache-control')).toBe('no-store')
  expect(await r.json()).toEqual({ kind: 'disabled' })
})

test('compares in the order of chosen base, worktree, project, upstream and repository default', async () => {
  let project: string | undefined = 'project'
  let pinned: string | undefined = 'worktree'
  const { get } = await rig({
    defaultBaseRef: async () => 'main',
    listRepos: async () => [
      { id: 'r', name: 'repo', path: '/p', hidden: false, ...(project ? { worktreeBaseRef: project } : {}) },
    ],
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [
        { id: 'w', repoId: 'r', branch: 'dev', path: '/p', isMain: true, ...(pinned ? { baseRef: pinned } : {}) },
      ],
    }),
  })
  const base = async (q = '&upstream=origin%2Fdev') =>
    ((await (await get('/git/compare?worktree=w' + q)).json()) as { base: string }).base
  expect(await base('&base=manual&upstream=origin%2Fdev')).toBe('manual')
  expect(await base()).toBe('worktree')
  pinned = undefined
  expect(await base()).toBe('project')
  project = undefined
  expect(await base()).toBe('origin/dev')
  expect(await base('')).toBe('main')
})

test('diff encoding is validated and default UTF-8 is omitted', async () => {
  const { get, fake } = await rig()
  const diff = '/git/diff?worktree=wt-1&path=a&staged=1'
  expect((await get(diff + '&fileEncoding=euckr&guessFileEncoding=0')).status).toBe(200)
  expect(fake.agentCalls).toContainEqual({
    method: 'git.diff',
    args: ['wt-1', 'a', true, { fileEncoding: 'euckr', guessFileEncoding: false }],
  })
  const head = 'b'.repeat(40)
  expect(
    (
      await get(
        `/git/compare/diff?worktree=wt-1&path=b.md&oldPath=a.md&mergeBase=${A}&head=${head}&fileEncoding=utf8&guessFileEncoding=1`,
      )
    ).status,
  ).toBe(200)
  expect(fake.agentCalls).toContainEqual({
    method: 'git.compareDiff',
    args: ['wt-1', { path: 'b.md', oldPath: 'a.md', mergeBase: A, head }, { guessFileEncoding: true }],
  })
  for (const invalid of ['fileEncoding=unknown', 'guessFileEncoding=2'])
    expect((await get(diff + '&' + invalid)).status).toBe(400)
})

test('missing worktrees never reach the Git methods', async () => {
  const { get, fake } = await rig()
  for (const method of ['status', 'history', 'branches']) {
    const r = await get('/git/' + method + '?worktree=removed')
    expect(r.status).toBe(404)
    expect(await r.json()).toMatchObject({ code: 'worktree_gone' })
  }
  expect(fake.agentCalls.filter((c) => c.method.startsWith('git.'))).toEqual([])
})

test('a worktree removed between lookup and status returns a safe error', async () => {
  const { get } = await rig({
    git: {
      ...(await import('./fake-orca.js')).fakeOrca().deps.git,
      status: async () => {
        throw new OrcaRpcError('git.status', 'selector_not_found', 'removed')
      },
    },
  })
  const r = await get('/git/status?worktree=wt-1')
  expect(r.status).toBe(404)
  expect(await r.json()).toEqual({ code: 'worktree_gone', message: expect.not.stringContaining('selector_not_found') })
})

test('file reads and listings reject invalid paths before contacting Orca', async () => {
  const { get, fake } = await rig()
  for (const method of ['read', 'list']) {
    for (const path of ['../other', '.git/config', '/outside', 'C:\\outside', 'a\0b']) {
      const res = await get('/files/' + method + '?' + new URLSearchParams({ worktree: WT, path }))
      expect(res.status).toBe(400)
    }
  }
  expect(fake.agentCalls.filter((c) => c.method.startsWith('files.'))).toEqual([])
})

test('only a directory listing can omit the path or use an empty path for the root', async () => {
  const { get, fake } = await rig()
  for (const suffix of ['', '&path=']) {
    const query = '?worktree=' + encodeURIComponent(WT) + suffix
    expect((await get('/files/read' + query)).status).toBe(400)
    expect((await get('/files/list' + query)).status).toBe(200)
  }
  expect(fake.agentCalls.filter((c) => c.method.startsWith('files.'))).toEqual([
    { method: 'files.list', args: [WT, ''] },
    { method: 'files.list', args: [WT, ''] },
  ])
})
