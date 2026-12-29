import { AgentRelay } from '../src/agents/agent-relay.js'
import { LocalViews } from '../src/agents/local-views.js'
import { TeamTurns } from '../src/tasks/team-turns.js'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { CliLookup } from '../src/callers/cli-lookup.js'
import { CliMessages } from '../src/callers/cli-messages.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { ChatHalt } from '../src/tasks/chat-halt.js'
import { CliSessions } from '../src/tasks/cli-sessions.js'
import { CliTasks } from '../src/tasks/cli-tasks.js'
import { TaskStore } from '../src/tasks/task-store.js'
import { TaskWatch } from '../src/tasks/task-watch.js'
import { fakeOrca } from './fake-orca.js'

async function fixture(gitProject = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cli-work-')))
  const store = openStore(join(root, 'store'))
  const project = join(root, 'project')
  mkdirSync(project)
  if (gitProject) {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: project, stdio: 'pipe' })
    git('init', '-b', 'main')
    git(
      '-c',
      'user.name=Tester',
      '-c',
      'user.email=tester@example.com',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '--allow-empty',
      '-m',
      'Initial',
    )
    writeFileSync(join(project, 'draft'), 'uncommitted')
  }
  const deps = { ...fakeOrca().deps, disabled: true }
  const log = vi.fn()
  const hosts = new HostsService(store, deps, log)
  const run = vi.fn(async (t: ProviderTurn) => {
    t.connected(t.sessionId)
    t.started(randomUUID())
    const text = t.text.includes('Task: tk_') ? 'original answer\npitter: 끝냄' : 'another answer\npitter: 못 끝냄'
    t.item({ kind: 'assistant', id: 'reply', revision: 1, text })
  })
  const owner = new LocalSessions({
    store,
    providers: [{ id: 'stub', available: async () => true, run }],
    resolve: (host, id) => (id.startsWith('bot::') ? root : hosts.localProjects(host)!.root(id)),
  })
  hosts.localSessions = owner
  hosts.start()
  onTestFinished(() => {
    hosts.stop()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const connection = vi.spyOn(hosts, 'connection')
  const lookup = new CliLookup(hosts, log)
  const caller = lookup.local()
  const hostId = caller.hostId!
  const { worktree: worktreeId } = await hosts.localProjects(hostId)!.register(project)
  const from = { me: 'origin', here: { cwd: project, real: project } }
  const chat = { hostId, worktreeId, agent: 'stub' }
  await owner.ensureAutomation({ ...chat, sessionId: from.me })
  await owner.ensureAutomation({ ...chat, sessionId: 'another' })
  const messages = new CliMessages(hosts, lookup, deps, log)
  const watcher = Object.assign(new EventEmitter(), { find: () => undefined, ready: () => false })
  const build = () => {
    const saved = new TaskStore(store)
    const watch = new TaskWatch({ tasks: saved, hosts, watcher, deps, log })
    watch.stop()
    const tasks = new CliTasks(hosts, lookup, messages, deps, saved, watch)
    const halts = new ChatHalt({ hosts, watcher, deps, note: log })
    const sessions = new CliSessions({
      hosts,
      lookup,
      messages,
      deps,
      halts,
      store,
      tasks: saved,
      assistant: () => undefined,
    })
    return { watch, tasks, saved, sessions }
  }
  const q = { from, worktreeId, agent: 'stub', body: 'evaluate', requestId: randomUUID() }
  return { ...build(), build, owner, connection, run, messages, caller, q, hostId, lookup }
}

it('returns the requested turn once to its original chat after a lost acknowledgement and replay', async () => {
  const { q, caller, tasks, watch, saved, owner, run, connection, build, hostId } = await fixture()
  const start = { ...q, title: 'Check' }
  const [{ task }, again] = await Promise.all([tasks.start(start, caller), tasks.start(start, caller)])
  expect(again.task.id).toBe(task.id)
  expect(saved.all()).toHaveLength(1)
  await expect(tasks.start({ ...start, from: { ...q.from, me: 'another' } }, caller)).rejects.toMatchObject({
    status: 403,
  })
  const wait = (requestId: string) => owner.waitAutomation({ hostId, requestId, timeoutMs: 2000 })
  expect((await wait(q.requestId)).status).toBe('done')
  const later = randomUUID()
  await owner.submitAutomation({ hostId, sessionId: task.sessionId, text: 'later', requestId: later })
  expect((await wait(later)).status).toBe('done')
  const submit = owner.submitAutomation.bind(owner)
  vi.spyOn(owner, 'submitAutomation').mockImplementationOnce(async (m) => {
    await submit(m)
    throw new Error('lost acknowledgement')
  })
  await watch.sweep()
  const news = saved.get(task.id)!.news!
  expect(news).toMatchObject({ state: 'done', how: 'held', answer: 'original answer\npitter: 끝냄' })
  expect((await wait(news.requestId)).sessionId).toBe(q.from.me)
  const resumed = build()
  await resumed.watch.sweep()
  await resumed.watch.sweep()
  expect(resumed.saved.get(task.id)!.news).toMatchObject({ requestId: news.requestId, how: 'sent' })
  expect(run.mock.calls.map(([t]) => t.sessionId)).toEqual([task.sessionId, task.sessionId, q.from.me])
  expect(connection).not.toHaveBeenCalled()
})

it('starts, sends, waits, reads and closes a local session without invoking a remote transport', async () => {
  const { q, caller, messages, sessions, run, connection } = await fixture()
  const sent = await messages.start(q, caller)
  expect(await messages.start(q, caller)).toEqual(sent)
  const wait = (requestId: string) => messages.wait({ requestId, timeoutMs: 2000 })
  expect(await wait(q.requestId)).toEqual({
    hostId: sent.hostId,
    host: sent.host,
    requestId: q.requestId,
    status: 'done',
    outcome: 'success',
    shared: false,
  })
  const next = { ...q, body: 'follow up', requestId: randomUUID() }
  await messages.send(sent.sessionId, next, caller)
  expect((await wait(next.requestId)).status).toBe('done')
  await expect(messages.send('another', next, caller)).rejects.toThrow()
  expect((await messages.read(sent.sessionId, { limit: 1 })).entries).toMatchObject([
    { kind: 'message', role: 'assistant', text: 'another answer\npitter: 못 끝냄' },
  ])
  expect((await sessions.close(sent.sessionId, { from: q.from, stop: false }, caller)).outcome).toBe('closed')
  expect((await sessions.close(sent.sessionId, { from: q.from, stop: false }, caller)).outcome).toBe('already')
  await expect(messages.start(q, caller)).rejects.toThrow()
  expect(run).toHaveBeenCalledTimes(2)
  expect(connection).not.toHaveBeenCalled()
})

it('keeps private channel folders and their sessions out of CLI targets', async () => {
  const { q, hostId, caller, lookup, owner, messages, tasks, run } = await fixture()
  const worktreeId = 'bot::private'
  const sessionId = 'private'
  await owner.ensureAutomation({ hostId, worktreeId, agent: q.agent, sessionId })
  const { sessions } = await lookup.sessions({}, caller)
  expect(sessions.some((s) => s.id === sessionId)).toBe(false)
  await expect(messages.start({ ...q, worktreeId }, caller)).rejects.toMatchObject({ status: 404 })
  await expect(tasks.start({ ...q, title: 'Check', worktreeId }, caller)).rejects.toMatchObject({ status: 404 })
  await expect(messages.read(sessionId, { limit: 5 })).rejects.toMatchObject({ status: 404 })
  await expect(messages.send(sessionId, q, caller)).rejects.toMatchObject({ status: 404 })
  expect(run).not.toHaveBeenCalled()
})

it('resumes a task with the original request when its first acknowledgement was lost', async () => {
  const { q, caller, tasks, owner, run, build, hostId } = await fixture()
  const submit = owner.submitAutomation.bind(owner)
  vi.spyOn(owner, 'submitAutomation').mockImplementationOnce(async (m) => {
    await submit(m)
    throw new Error('lost acknowledgement')
  })
  const start = { ...q, title: 'Check' }
  await expect(tasks.start(start, caller)).rejects.toThrow()
  const resumed = build()
  const { task } = await resumed.tasks.start(start, caller)
  expect((await owner.waitAutomation({ hostId, requestId: q.requestId, timeoutMs: 2000 })).status).toBe('done')
  await resumed.watch.sweep()
  expect(resumed.saved.get(task.id)?.news?.how).toBe('sent')
  expect(run.mock.calls.map(([t]) => t.sessionId)).toEqual([task.sessionId, q.from.me])
})

it('cancels a running local task without routing the cancellation as a failure', async () => {
  const { q, caller, tasks, run, watch, saved, connection } = await fixture()
  run.mockImplementationOnce(async (t) => {
    t.connected(t.sessionId)
    t.started(randomUUID())
    await new Promise<void>((resolve) => t.signal.addEventListener('abort', () => resolve(), { once: true }))
  })
  const { task } = await tasks.start({ ...q, title: 'Check' }, caller)
  const result = await tasks.stop(task.id, { me: q.from.me }, caller)
  expect(result.outcome).toBe('halted')
  await watch.sweep()
  expect(saved.get(task.id)?.news).toBeNull()
  expect(run).toHaveBeenCalledOnce()
  expect(connection).not.toHaveBeenCalled()
})

it('starts the worker on the selected fresh branch and reuses the saved target', async () => {
  const { q, caller, tasks, run, lookup, connection } = await fixture(true)
  const start = { ...q, worktreeId: undefined, title: 'New branch', fresh: { from: q.worktreeId, name: 'fresh-topic' } }
  const { task, left } = await tasks.start(start, caller)
  expect(left).toBe(1)
  expect(task.worktreeId).not.toBe(q.worktreeId)
  const target = await lookup.worktree(task.worktreeId!)
  expect(target.branch).toBe('fresh-topic')
  expect((await tasks.start(start, caller)).task.worktreeId).toBe(target.id)
  expect(run).toHaveBeenCalledOnce()
  expect(run.mock.calls[0]![0].cwd).toBe(target.path)
  expect(connection).not.toHaveBeenCalled()
}, 30000)

it('counts one local turn across provider binding and enforces the next turn limit', async () => {
  const { owner, hostId, q } = await fixture()
  const views = new LocalViews(owner)
  const relay = new AgentRelay({
    local: views,
    deps: fakeOrca().deps,
    log: vi.fn(),
    capabilities: () => [],
    clientId: 'test',
    connection: () => {
      throw Error('unexpected')
    },
  })
  const turns = new TeamTurns(relay)
  const stop = vi.fn(() => turns.detach('run'))
  turns.watch('run', hostId, [q.from.me], 1, stop)
  try {
    for (let n = 0; n < 2; n++) {
      const requestId = randomUUID()
      await owner.submitAutomation({ hostId, sessionId: q.from.me, text: 'test', requestId })
      await owner.waitAutomation({ hostId, requestId, timeoutMs: 2000 })
      expect(stop).toHaveBeenCalledTimes(n)
    }
  } finally {
    turns.detach('run')
  }
})
