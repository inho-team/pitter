import { Hono } from 'hono'
import {
  appendFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { Session } from '@pitter/daemon/protocol'
import type { PastSession } from '@pitter/protocol'
import { LocalHistory } from '../src/agents/local-session-history.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { mountPastSessions } from '../src/app/past-sessions.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'
import { session } from './fake-daemon.js'

const providerId = '1a223344-aaaa-4444-8888-1234567890ab'
const other = '1a223344-bbbb-4444-8888-1234567890ab'
async function fixture(phase?: 'idle' | 'closed' | 'uncertain') {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'pt-past-')))
  const cwd = join(home, 'project')
  mkdirSync(cwd)
  const store = openStore(join(home, 'data'))
  const projects = new LocalProjects(store, () => {})
  const { worktree: worktreeId } = await projects.register(cwd)
  const scope = { hostId: 'local', worktreeId }
  if (phase)
    new LocalHistory(store).save(
      {
        cwd,
        phase,
        providerId,
        startedAt: 1,
        userId: 'u',
        lastEvent: 0,
        count: 0,
        summary: { ...scope, sessionId: 'app', agent: 'codex', title: 'App session', status: 'idle', updatedAt: 1 },
      },
      [{ kind: 'user', id: 'u', text: 'Message', revision: 0 }],
    )
  const localSessions = new LocalSessions({ store, providers: [], resolve: () => cwd })
  onTestFinished(() => {
    localSessions.dispose()
    store.close()
    rmSync(home, { recursive: true, force: true })
  })
  const active: Session[] = []
  const launch = vi.fn(async () => 'krill:new')
  const sessions = vi.fn(async () => active)
  const hosts = { localProjects: (id: string) => (id === 'local' ? projects : undefined), localSessions }
  const app = new Hono()
  mountPastSessions(app, { hosts, store, terminals: { launch, sessions } }, home)
  const post = (body: object) =>
    app.request('/api/v1/past-sessions', { method: 'POST', body: JSON.stringify({ ...scope, ...body }) })
  const list = async () => {
    const response = await post({ action: 'list' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.status).toBe(200)
    return ((await response.json()) as { sessions: PastSession[] }).sessions
  }
  function add(agent = 'codex', id = providerId, path = cwd, name = id) {
    const file =
      agent === 'codex'
        ? join(home, '.codex', 'sessions', '2026', '01', '01', 'rollout-2026-01-01T01-00-00-' + name + '.jsonl')
        : join(home, '.claude', 'projects', '-project', name + '.jsonl')
    mkdirSync(dirname(file), { recursive: true })
    const lines =
      agent === 'codex'
        ? [
            { type: 'session_meta', payload: { id, cwd: path } },
            { type: 'event_msg', payload: { type: 'user_message', message: 'First task' } },
          ]
        : [{ type: 'user', sessionId: id, cwd: path, message: { content: [{ type: 'text', text: 'Second task' }] } }]
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n'))
    return file
  }
  return { home, cwd, scope, store, post, list, add, active, launch, sessions, localSessions }
}

test('CLI transcripts are scoped by the registered project and launch only fixed argument tuples', async () => {
  const f = await fixture()
  f.add()
  f.add('claude', other)
  f.add('codex', other, '/another')
  const rows = await f.list()
  expect(rows).toHaveLength(2)
  expect(JSON.stringify(rows)).not.toContain(providerId)
  expect(JSON.stringify(rows)).not.toContain(f.home)
  for (const row of rows) {
    expect(row.action).toBe('resume')
    expect(await (await f.post({ action: 'resume', id: row.id })).json()).toEqual({
      action: 'terminal',
      terminalId: 'krill:new',
    })
  }
  expect(f.launch).toHaveBeenCalledWith('local', f.scope.worktreeId, ['codex', 'resume', providerId])
  expect(f.launch).toHaveBeenCalledWith('local', f.scope.worktreeId, ['claude', '--resume', other])
})

test('an open local chat takes precedence and its stale attach cannot start a new shell', async () => {
  const f = await fixture('idle')
  f.add()
  const rows = await f.list()
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ action: 'attach', title: 'App session', deletable: false })
  const id = rows[0]!.id
  expect(await (await f.post({ action: 'attach', id })).json()).toEqual({ action: 'chat', sessionId: 'app' })
  expect((await f.post({ action: 'delete', id, confirmed: true })).status).toBe(403)
  f.localSessions.close({ v: 1, type: 'agent.close', hostId: 'local', sessionId: 'app' })
  expect((await f.post({ action: 'attach', id })).status).toBe(403)
  expect((await f.post({ action: 'resume', id })).status).toBe(403)
  expect(f.launch).not.toHaveBeenCalled()
  const [closed] = await f.list()
  expect(closed).toMatchObject({ action: 'resume', deletable: false })
  expect((await f.post({ action: 'resume', id: closed!.id })).status).toBe(200)
})

test('unknown state, a mismatched filename, or a command in an identifier never launches an agent', async () => {
  const f = await fixture('uncertain')
  f.add('codex', 'bad;quit', f.cwd, providerId)
  f.add('claude', other, f.cwd, providerId)
  const rows = await f.list()
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ action: 'unknown', deletable: false })
  expect((await f.post({ action: 'resume', id: rows[0]!.id })).status).toBe(403)
  expect(f.launch).not.toHaveBeenCalled()
})

test('a live terminal is identified by its resume tuple and never by its title', async () => {
  const f = await fixture()
  f.add()
  const t = session('open', {
    cwd: f.cwd,
    worktreeId: f.scope.worktreeId,
    agent: { app: 'codex', state: 'working', at: 1 },
  })
  f.active.push(t)
  expect((await f.list())[0]).toMatchObject({ action: 'unknown', deletable: false })
  t.resume = ['codex', 'resume', providerId]
  const [row] = await f.list()
  expect(row).toMatchObject({ action: 'attach', deletable: false })
  expect(await (await f.post({ action: 'attach', id: row!.id })).json()).toEqual({
    action: 'terminal',
    terminalId: 'krill:open',
  })
  expect(f.launch).not.toHaveBeenCalled()
})

test('an approved local folder is required before and after the scan', async () => {
  const f = await fixture()
  f.add()
  expect((await f.post({ action: 'list', hostId: 'remote' })).status).toBe(403)
  expect((await f.post({ action: 'list', worktreeId: 'unknown' })).status).toBe(403)
  expect(f.sessions).not.toHaveBeenCalled()
  f.sessions.mockImplementationOnce(async () => {
    renameSync(f.cwd, f.cwd + '-old')
    mkdirSync(f.cwd)
    return []
  })
  expect((await f.post({ action: 'list' })).status).toBe(403)
})

test('deletion requires confirmation for this exact unchanged transcript', async () => {
  const f = await fixture()
  const file = f.add()
  const [row] = await f.list()
  expect(row?.deletable).toBe(true)
  const request = { action: 'delete', id: row!.id }
  expect((await f.post(request)).status).toBe(400)
  appendFileSync(file, '\n{}\n')
  expect((await f.post({ ...request, confirmed: true })).status).toBe(403)
  expect(existsSync(file)).toBe(true)
  const [updated] = await f.list()
  expect(await (await f.post({ ...request, id: updated!.id, confirmed: true })).json()).toEqual({ action: 'deleted' })
  expect(existsSync(file)).toBe(false)
})

test('links cannot grant access to other files', async () => {
  const f = await fixture()
  const file = f.add()
  const outside = join(f.home, 'outside')
  renameSync(file, outside)
  symlinkSync(outside, file, 'file')
  expect(await f.list()).toEqual([])
  rmSync(file)
  linkSync(outside, file)
  expect(await f.list()).toEqual([])
  expect(existsSync(outside)).toBe(true)
})

test('an imported ID alone neither authorizes execution nor allows deletion of a matching local record', async () => {
  const f = await fixture()
  f.store.setSetting('archive.v1.chats', [
    {
      agent: 'codex',
      hostId: 'old',
      sessionId: 'old-chat',
      providerId,
      worktreeId: 'old-folder',
      path: f.cwd,
      branch: 'main',
      kind: 'chat',
    },
  ])
  expect(await f.list()).toEqual([])
  f.add()
  const [row] = await f.list()
  expect(row?.deletable).toBe(false)
  expect((await f.post({ action: 'delete', id: row!.id, confirmed: true })).status).toBe(403)
})

test('a concurrent resume cannot launch a second copy', async () => {
  const f = await fixture('closed')
  const [row] = await f.list()
  const request = { action: 'resume', id: row!.id }
  const started = Promise.withResolvers<string>()
  f.launch.mockReturnValueOnce(started.promise)
  const first = f.post(request)
  await vi.waitFor(() => expect(f.launch).toHaveBeenCalledOnce())
  expect((await f.post(request)).status).toBe(409)
  started.resolve('krill:new')
  expect((await first).status).toBe(200)
})

test('a large tool event before a user message does not hide the session', async () => {
  const f = await fixture()
  const file = f.add()
  const [header, message] = readFileSync(file, 'utf8').split('\n')
  writeFileSync(file, [header, JSON.stringify({ tool: '정보'.repeat(100000) }), message].join('\n'))
  expect(await f.list()).toMatchObject([{ title: 'First task', action: 'resume' }])
})

test('resume refuses a transcript changed while checking live terminals', async () => {
  const f = await fixture()
  const file = f.add()
  const [row] = await f.list()
  f.sessions.mockImplementationOnce(async () => {
    appendFileSync(file, '\n{}')
    return []
  })
  expect((await f.post({ action: 'resume', id: row!.id })).status).toBe(403)
  expect(f.launch).not.toHaveBeenCalled()
})
