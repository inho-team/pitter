import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import type { CheckpointResult } from '@pitter/protocol'
import { fakeOrca } from './fake-orca.js'
import { checkpointHosts, mountCheckpoints } from '../src/git/checkpoint-hosts.js'
import { openStore } from '../src/storage/store.js'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { Checkpoints } from '../src/git/checkpoints.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function setup(limit?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-checkpoint-'))
  dirs.push(dir)
  const root = join(dir, 'repo')
  mkdirSync(root)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.hooksPath=/dev/null', ...args],
      { cwd: root, encoding: 'utf8' },
    )
  const put = (name: string, text: string) => writeFileSync(join(root, name), text)
  const read = (name: string) => readFileSync(join(root, name), 'utf8')
  git('init', '-q')
  put('a', 'base')
  put('.gitignore', 'secret\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  const store = new Checkpoints(dir, limit)
  const place = { hostId: 'host', worktree: 'tree', root }
  const run = (action: 'list' | 'create' | 'preview' | 'restore', id = '', token = '') =>
    store.run(place, { action, id, token, worktree: 'tree' }, async () => false)
  return { dir, root, git, put, read, store, place, run }
}
test('restores raw working files, keeps the index and HEAD, and captures undo', async () => {
  const { put, read, git, run } = setup()
  put('a', 'staged')
  git('add', 'a')
  put('a', 'unstaged')
  put('b', 'new')
  const id = (await run('create')).entries[0]!.id
  put('a', 'later')
  put('secret', 'private')
  put('c', 'added')
  const before = git('rev-parse', 'HEAD')
  const preview = await run('preview', id)
  expect(preview.files.map((f) => f.path)).toEqual(['a', 'c'])
  const undo = (await run('restore', id, preview.token)).entries[0]!
  expect(undo.label).toBe('undo')
  expect(read('a')).toBe('unstaged')
  expect(() => read('c')).toThrow()
  expect(read('secret')).toBe('private')
  expect(git('show', ':a')).toBe('staged')
  expect(git('rev-parse', 'HEAD')).toBe(before)
  await run('restore', undo.id, (await run('preview', undo.id)).token)
  expect(read('a')).toBe('later')
  expect(read('c')).toBe('added')
})
test('rejects stale previews, missing snapshots, busy agents and symlink replacements before any write', async () => {
  const { run, put, read, root, place, store } = setup()
  const id = (await run('create')).entries[0]!.id
  put('a', 'agent')
  const { token } = await run('preview', id)
  put('other', 'user')
  expect((await run('restore', id, token)).error).toBe('changed')
  expect((await run('preview', 'missing')).error).toBe('missing')
  expect((await store.run(place, { action: 'restore', id, token, worktree: 'tree' }, async () => true)).error).toBe(
    'busy',
  )
  symlinkSync('a', join(root, 'link'))
  expect((await run('restore', id, token)).error).toBeTruthy()
  expect(read('a')).toBe('agent')
  expect(read('other')).toBe('user')
})

test('preserves later commits, identifies exact renames and refuses overlapping edits', async () => {
  const { run, put, git, read } = setup()
  const id = (await run('create')).entries[0]!.id
  git('mv', 'a', 'moved')
  git('commit', '-qm', 'move')
  const head = git('rev-parse', 'HEAD')
  const preview = await run('preview', id)
  expect(preview).toMatchObject({
    commits: 1,
    files: [{ kind: 'renamed', path: 'moved', oldPath: 'a', committed: true }],
  })
  put('moved', 'user')
  expect((await run('preview', id)).error).toBe('conflict')
  expect((await run('restore', id, preview.token)).error).toBe('changed')
  expect(read('moved')).toBe('user')
  put('moved', 'base')
  expect((await run('restore', id, preview.token)).error).toBeUndefined()
  expect(git('rev-parse', 'HEAD')).toBe(head)
  expect(git('show', ':moved')).toBe('base')
  expect(read('a')).toBe('base')
})
test('refuses a corrupt blob and a staging-only change without overwriting files', async () => {
  const { run, git, read, put, dir } = setup()
  const id = (await run('create')).entries[0]!.id
  put('a', 'user')
  const { token } = await run('preview', id)
  git('add', 'a')
  expect((await run('restore', id, token)).error).toBe('changed')
  const db = new DatabaseSync(join(dir, 'checkpoints.sqlite'))
  db.exec("UPDATE blobs SET data=x'11'")
  db.close()
  expect((await run('preview', id)).error).toBe('missing')
  expect(read('a')).toBe('user')
  expect(git('show', ':a')).toBe('user')
})
test('deduplicates and prunes by count and global byte limit without dropping the last good save', async () => {
  const { run, dir } = setup()
  for (let n = 0; n < 21; n++) await run('create')
  expect((await run('list')).entries).toHaveLength(20)
  const db = new DatabaseSync(join(dir, 'checkpoints.sqlite'))
  expect(db.prepare('SELECT count(*) AS n FROM blobs').get()?.n).toBe(2)
  db.close()
  const small = setup(4096)
  small.put('a', 'a'.repeat(2000))
  const old = (await small.run('create')).entries[0]!
  small.put('a', 'b'.repeat(2000))
  const latest = await small.run('create')
  expect(latest.entries).toHaveLength(1)
  expect(latest.entries[0]!.id).not.toBe(old.id)
  small.put('a', 'c'.repeat(3999))
  expect((await small.run('create')).error).toBe('limit')
  expect((await small.run('list')).entries).toEqual(latest.entries)
}, 20000)
test('refuses unmerged paths and protects ignored destinations', async () => {
  const { git, put, read, run, root } = setup()
  put('z', 'old')
  const id = (await run('create')).entries[0]!.id
  put('a', 'user')
  put('.gitignore', 'z\n')
  put('z', 'ignored')
  const result = await run('preview', id)
  expect(result.error).toBe('changed')
  expect(read('a')).toBe('user')
  expect(read('z')).toBe('ignored')
  const blob = git('rev-parse', 'HEAD:a').trim()
  git('update-index', '--force-remove', 'a')
  execFileSync('git', ['update-index', '--index-info'], {
    cwd: root,
    input: `100644 ${blob} 2\ta\n100644 ${blob} 3\ta\n`,
  })
  expect((await run('preview', id)).error).toBe('conflict')
  expect(read('a')).toBe('user')
})

test('captures the first and next messages before dispatch and refuses remote or busy restores', async () => {
  const { dir, root, put, read } = setup()
  let sessionId = ''
  let turnId = ''
  const sent: string[] = []
  let working = false
  const { deps } = fakeOrca({
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [{ id: 'tree', repoId: 'repo-1', branch: 'main', path: root, isMain: true }],
    }),
    listOpenAgents: async () => ({
      truncated: false,
      agents: [
        {
          sessionId,
          kind: 'chat',
          worktreeId: 'tree',
          agent: 'codex',
          status: working ? 'working' : 'idle',
          workspace: 'repo',
          repo: 'repo',
          title: null,
          lastMessage: null,
          updatedAt: 0,
        },
      ],
    }),
    createAgentSession: async (_conn, _args, turn) => {
      sessionId = turn!.sessionId
      turnId = turn!.turnId
      put('a', 'first')
      return { sessionId, fence: 1 }
    },
    sendAgentMessage: async (_conn, _id, _fence, _text, _images, _how, turn) => {
      sent.push(_text)
      turnId = turn!.turnId
      put('a', 'second')
      return { fence: 2 }
    },
  })
  const store = openStore(dir)
  const hosts = checkpointHosts(store, deps, () => {}, undefined, dir)
  try {
    const local = await hosts.addLocal('local')
    const remote = await hosts.addFromCode('remote', 'fake')
    const app = new Hono()
    mountCheckpoints(app, hosts)
    const post = async (body: object, host = local.id) =>
      (await (
        await app.request('/api/v1/hosts/' + host + '/git/checkpoints', {
          method: 'POST',
          body: JSON.stringify({ worktree: 'tree', ...body }),
        })
      ).json()) as CheckpointResult
    expect((await post({ action: 'create' }, remote.id)).error).toBe('unsupported')
    expect((await post({ action: 'create', worktree: root })).error).toBe('unsupported')
    const conn = hosts.connection(local.id)
    await deps.createAgentSession(conn, { worktreeId: 'tree', text: 'first', agent: 'codex' })
    const first = await post({ action: 'preview', turnId, sessionId })
    expect(first.files).toMatchObject([{ path: 'a', added: 1, removed: 1 }])
    await deps.sendAgentMessage(conn, sessionId, 1, 'second')
    const second = await post({ action: 'preview', turnId, sessionId })
    expect(second.entries).toHaveLength(2)
    expect(second.selected).not.toBe(first.selected)
    const request = { action: 'restore', id: second.selected, token: second.token }
    working = true
    expect((await post(request)).error).toBe('busy')
    expect(read('a')).toBe('second')
    working = false
    expect((await post({ ...request, mode: 'conversation' })).error).toBe('unsupported')
    expect(read('a')).toBe('second')
    expect((await post(request)).error).toBeUndefined()
    expect(read('a')).toBe('first')
    await deps.sendAgentMessage(conn, sessionId, 2, 'continue')
    expect(sent[1]).toContain(new Date(second.entries[0]!.at).toISOString())
    expect(sent[1]).toContain('continue')
    await deps.sendAgentMessage(conn, sessionId, 3, 'again')
    expect(sent[2]).toBe('again')
  } finally {
    hosts.stop()
    store.close()
  }
})

test('rejects an agent starting during confirmation and concurrent requests', async () => {
  const { store, place, put, read, run } = setup()
  const id = (await run('create')).entries[0]!.id
  put('a', 'pending')
  const { token } = await run('preview', id)
  let checks = 0
  const restore = store.run(place, { worktree: 'tree', action: 'restore', id, token }, async () => ++checks === 2)
  expect((await run('create')).error).toBe('busy')
  expect((await restore).error).toBe('busy')
  expect(read('a')).toBe('pending')
})

test('validates the final state even if an unrelated untracked file changes during the agent check', async () => {
  const { store, place, put, read, run } = setup()
  const id = (await run('create')).entries[0]!.id
  put('a', 'user')
  const { token } = await run('preview', id)
  let n = 0
  const response = await store.run(place, { action: 'restore', worktree: 'tree', id, token }, async () => {
    if (++n === 2) put('b', 'late')
    return false
  })
  expect(response.error).toBe('changed')
  expect(read('a')).toBe('user')
  expect(read('b')).toBe('late')
  expect((await run('list')).entries).toHaveLength(1)
})
test('restores binary files and deleted untracked contents without creating Git refs', async () => {
  const { root, run, git } = setup()
  const binary = join(root, 'binary file')
  const bytes = Buffer.from([0, 255, 1])
  writeFileSync(binary, bytes)
  const refs = git('show-ref')
  const id = (await run('create')).entries[0]!.id
  rmSync(binary)
  const preview = await run('preview', id)
  expect(preview.files).toMatchObject([{ path: 'binary file', kind: 'deleted', added: null, removed: null }])
  expect((await run('restore', id, preview.token)).error).toBeUndefined()
  expect(readFileSync(binary)).toEqual(bytes)
  expect(git('show-ref')).toBe(refs)
})

test('manual restore notices survive restart and failed delivery, scoped to affected conversations', async () => {
  const { run, place, store, put, dir } = setup()
  const entry = (await run('create')).entries[0]!
  put('a', 'later')
  const preview = await run('preview', entry.id)
  const result = await store.run(
    place,
    { action: 'restore', id: entry.id, worktree: place.worktree, token: preview.token },
    async (sessions) => {
      sessions.set('before', entry.at - 1)
      sessions.set('after', entry.at)
      return false
    },
  )
  expect(result.checkpointDrift).toBe(entry.at)
  const journal = new Checkpoints(dir)
  const echo = async (text: string) => text
  expect(await journal.send(place.hostId, 'before', 'continue', echo)).toBe('continue')
  await expect(
    journal.send(place.hostId, 'after', 'continue', async () => {
      throw Error('offline')
    }),
  ).rejects.toThrow('offline')
  expect(await journal.send(place.hostId, 'after', 'continue', echo)).toContain(new Date(entry.at).toISOString())
  expect(await journal.send(place.hostId, 'after', 'again', echo)).toBe('again')
})
