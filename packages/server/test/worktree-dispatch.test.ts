import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Ticket, CliTask, ChannelSnapshot } from '@pitter/protocol'
import { expect, test, vi, onTestFinished } from 'vitest'
import { SessionLeases } from '../src/app/session-leases.js'
import { TicketsService } from '../src/teams/tickets.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { AgentStatusWatcher } from '../src/agents/agent-status.js'
import { startTestServer, screen, TOKEN } from './helpers.js'
import { localProfile, register, providers, ports, reply } from './local-workflow-fixture.js'

async function fixture(failed = false) {
  const dataDir = localProfile()
  const { hostId, roots } = await register(dataDir, [join(dataDir, 'repo'), join(dataDir, 'other')])
  const token = TOKEN
  const jobs: { sessionId: string; cwd: string; finish: () => void; signal: AbortSignal }[] = []
  const localProviders = providers(async (t) => {
    const gate = Promise.withResolvers<void>()
    jobs.push({ sessionId: t.sessionId, cwd: t.cwd, finish: gate.resolve, signal: t.signal })
    await Promise.race([
      gate.promise,
      new Promise<void>((_, reject) =>
        t.signal.addEventListener('abort', () => reject(t.signal.reason), { once: true }),
      ),
    ])
    reply(t, failed ? 'pitter: 못 끝냄' : 'pitter: 끝냄')
  })
  let server: Awaited<ReturnType<typeof startTestServer>>['server']
  const now = Date.now
  let offset = 0
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + offset)
  const watch = vi.spyOn(AgentStatusWatcher.prototype, 'sync')
  const list = vi.spyOn(LocalSessions.prototype, 'list')
  const wait = vi.spyOn(LocalSessions.prototype, 'waitAutomation')
  onTestFinished(async () => {
    for (const spy of [clock, watch, list, wait]) spy.mockRestore()
    await server?.close()
  })
  async function boot() {
    const t = await startTestServer({ ...ports, dataDir, sessionToken: token, localProviders })
    server = t.server
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:/)
  }
  async function request<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET', cli = false): Promise<T> {
    const key = cli ? (JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }).token : token
    const res = await fetch(server.url + (cli ? '/cli/v1/' : '/api/v1/') + path, {
      method,
      redirect: 'error',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    expect(res.status, path).toBe(200)
    return (await res.json()) as T
  }
  await boot()
  const workspace = { hostId, worktreeId: roots[0]!.worktree }
  const member = (await request<{ members: { id: string }[] }>('members', { name: 'Test', engine: 'claude' }))
    .members[0]!
  const team = (
    await request<{ teams: { id: string }[] }>('teams', {
      name: 'Auto',
      color: 'purple',
      memberIds: [member.id],
      leadId: member.id,
      pickUp: 'label',
      autoStartTickets: true,
      defaultSpace: workspace,
    })
  ).teams[0]!
  const ticket = async (id: string) =>
    (await request<{ tickets: Ticket[] }>('tickets')).tickets.find((t) => t.id === id)!
  const make = async (tag = 'manual') =>
    (
      await request<{ tickets: Ticket[] }>('tickets', { title: 'test ' + tag, tag, assigneeId: member.id, workspace })
    ).tickets.at(-1)!.id
  const start = (id: string) => request('tickets/' + id + '/start', {})
  const restart = async () => {
    await server.close()
    await boot()
  }

  const registered = watch.mock.calls.at(-1)![0]
  const source = watch.mock.contexts.at(-1)
  if (!(source instanceof AgentStatusWatcher)) throw new Error('No local agent watcher.')
  const watcher = source
  function reconnect(empty = false, elapsed = 45000) {
    watcher.sync([])
    offset += elapsed
    if (empty) list.mockReturnValueOnce([])
    watcher.sync(registered)
  }
  const task = (requestId: string, ticket?: string) =>
    request<{ started: { task: CliTask } }>(
      'tasks',
      {
        requestId,
        title: 'worker',
        body: 'local check',
        ticket,
        worktreeId: workspace.worktreeId,
        agent: 'claude',
        from: { here: { cwd: roots[0]!.path, real: roots[0]!.path } },
      },
      'POST',
      true,
    )
  const job = async (n: number) => {
    await vi.waitFor(() => expect(jobs).toHaveLength(n), { timeout: 6000 })
    const j = jobs[n - 1]!
    expect(j.cwd).toBe(roots[0]!.path)
    return j
  }
  return {
    request,
    phone: () => screen(server.url),
    workspace,
    member,
    team,
    make,
    ticket,
    start,
    restart,
    reconnect,
    jobs,
    job,
    task,
    wait,
    other: roots[1]!.worktree,
    watcher,
    advance: (ms: number) => {
      offset += ms
    },
  }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function workflow({ request, team }: Fixture) {
  const wf = (await request<{ workflows: { id: string }[] }>('workflows/ensure', { scope: 'team', ownerId: team.id }))
    .workflows[0]!
  const node = (id: string, kind: string, config: object) => ({ id, kind, title: id, sub: '', x: 0, y: 0, config })
  await request(
    'workflows/' + wf.id,
    {
      name: 'Local',
      nodes: [
        node('a', 'trigger.ticket', { event: 'created', tag: 'flow', autoTransition: true }),
        node('b', 'agent.assign', { who: 'assignee', instructions: 'check' }),
      ],
      edges: [{ id: 'e', from: 'a', to: 'b' }],
    },
    'PUT',
  )
  await request('workflows/' + wf.id + '/on', { on: true })
}

test.each([
  'reconnect',
  'flow-reconnect',
  'flow-cancel',
  'restart',
  'flow-cancel-restart',
  'empty-snapshot',
  'queued-change',
  'flow-restart',
  'restart-queued',
])('ticket worktree handoff: %s', async (mode) => {
  const f = await fixture()
  const flow = mode.startsWith('flow')
  if (flow) await workflow(f)
  const first = await f.make(flow ? 'flow' : 'Auto')
  const owner = await f.job(1)
  const one = await f.ticket(first)
  if (flow) expect(one.runId).toBeTruthy()
  else expect(one).toMatchObject({ status: 'progress', session: { sessionId: owner.sessionId } })
  const next = await f.make()
  if (mode.startsWith('flow-cancel')) await f.request('runs/' + one.runId + '/cancel', {})
  await f.start(next)
  expect((await f.ticket(next)).dispatch).toBe('waiting')
  if (mode.endsWith('restart') || mode === 'restart-queued') {
    // Local providers are interrupted on shutdown. The waiting ticket must require an explicit restart.
    await f.restart()
    expect(owner.signal.aborted).toBe(true)
    expect((await f.ticket(next)).dispatch).toBe('failed')
    expect(f.jobs).toHaveLength(1)
    await f.start(next)
  } else {
    if (mode.endsWith('reconnect') || mode === 'empty-snapshot') {
      f.reconnect(mode === 'empty-snapshot')
      expect((await f.ticket(next)).dispatch).toBe('waiting')
      f.reconnect(false, 0)
      expect((await f.ticket(next)).dispatch).toBe('waiting')
    }
    if (mode === 'queued-change')
      await f.request('tickets/' + next, { workspace: { ...f.workspace, worktreeId: f.other } }, 'PATCH')
    expect(f.jobs).toHaveLength(1)
    owner.finish()
  }
  let target = next
  if (mode === 'queued-change') {
    await expect.poll(async () => (await f.ticket(next)).dispatch).toBe('failed')
    expect(f.jobs).toHaveLength(1)
    target = await f.make()
    await f.start(target)
  }
  const second = await f.job(2)
  expect(second.sessionId).not.toBe(owner.sessionId)
  await expect
    .poll(() => f.ticket(target))
    .toMatchObject({ session: { sessionId: second.sessionId }, status: 'progress' })
})
test.each(['cli-drop', 'cli-drop-restart', 'cli-done', 'cli-failed', 'cli-done-restart'])(
  'CLI to ticket handoff: %s',
  async (mode) => {
    const f = await fixture(mode === 'cli-failed')
    await f.make()
    const { started } = await f.task(randomUUID(), 'PIT-1')
    expect(started.task).toMatchObject({ state: 'working', ticket: 'PIT-1' })
    const path = 'tasks/' + started.task.id
    const owner = await f.job(1)
    expect(owner.sessionId).toBe(started.task.sessionId)
    const current = async () => (await f.request<{ task: CliTask }>(path, undefined, 'GET', true)).task
    if (mode.includes('drop')) await f.request(path + '/drop', {}, 'POST', true)
    const next = await f.make()
    await f.start(next)
    expect((await f.ticket(next)).dispatch).toBe('waiting')
    expect(f.jobs).toHaveLength(1)
    if (mode === 'cli-drop-restart') {
      await f.restart()
      expect((await f.ticket(next)).dispatch).toBe('failed')
      await f.start(next)
    } else owner.finish()
    const second = await f.job(2)
    await expect.poll(async () => (await f.ticket(next)).session?.sessionId).toBe(second.sessionId)
    if (mode === 'cli-done-restart') await f.restart()
    expect((await current()).state).toBe(
      mode.includes('drop') ? 'dropped' : mode === 'cli-failed' ? 'not_done' : 'done',
    )
    expect(f.jobs).toHaveLength(2)
  },
)
test.each(['idle', 'restart', 'gone'])(
  'a missing channel receipt keeps the common queue locked: %s',
  async (mode) => {
    const f = await fixture()
    const { member, workspace, request } = f
    const channels = (body?: unknown) => request<ChannelSnapshot>('channels', body)
    const room = { name: 'Work', leadId: member.id, participants: [{ memberId: member.id, ref: workspace }] }
    const roomId = (await channels({ kind: 'room', room })).rooms[0]!.id
    f.wait.mockRejectedValueOnce(new Error('Receipt unavailable'))
    await channels({ kind: 'post', id: randomUUID(), roomId, text: 'Edit files' })
    const channel = await f.job(1)
    await expect
      .poll(async () => (await channels()).runs[0])
      .toMatchObject({ state: 'unknown', sessionId: channel.sessionId })
    if (mode === 'restart') {
      await f.restart()
      expect(channel.signal.aborted).toBe(true)
      expect((await channels()).runs[0]).toMatchObject({ state: 'unknown', sessionId: channel.sessionId })
    }
    await workflow(f)
    const flow = await f.ticket(await f.make('flow'))
    expect(flow.runId).toBeTruthy()
    if (mode !== 'restart') expect(f.jobs).toHaveLength(1)
    const { started } = await f.task(randomUUID())
    expect(started.task.state).toBe('waiting')
    const next = await f.make()
    await f.start(next)
    expect((await f.ticket(next)).dispatch).toBe('waiting')
    if (mode === 'gone') {
      f.reconnect(true, 0)
      f.advance(29000)
      f.watcher.emit('agents', workspace.hostId, [], [])
      expect(f.jobs).toHaveLength(1)
      f.advance(1001)
      f.watcher.emit('agents', workspace.hostId, [], [])
    } else if (mode === 'idle') channel.finish()
    const flowJob = await f.job(2)
    await request('runs/' + flow.runId + '/cancel', {})
    const task = async () => (await request<{ task: CliTask }>('tasks/' + started.task.id, undefined, 'GET', true)).task
    expect((await task()).state).toBe('waiting')
    flowJob.finish()
    const worker = await f.job(3)
    expect(worker.sessionId).toBe(started.task.sessionId)
    expect((await f.ticket(next)).dispatch).toBe('waiting')
    worker.finish()
    const last = await f.job(4)
    await expect.poll(async () => (await f.ticket(next)).session?.sessionId).toBe(last.sessionId)
  },
  20000,
)

test('a direct chat waits for a ticket in its folder and holds the next ticket until it finishes', async () => {
  const f = await fixture()
  await f.make('Auto')
  const first = await f.job(1)
  const ui = await f.phone()
  try {
    const chat = { type: 'agent.create', ...f.workspace, agent: 'codex', text: 'Review' } as const
    ui.send({ ...chat, reqId: 'behind' })
    ui.send({ ...chat, reqId: 'independent', worktreeId: f.other })
    await expect.poll(() => ui.ofType('agent.created').map((m) => m.reqId)).toEqual(['independent'])
    await expect.poll(() => f.jobs, { timeout: 6000 }).toHaveLength(2)
    expect(f.jobs[1]!.sessionId).toBe(ui.ofType('agent.created')[0]!.sessionId)
    first.finish()
    const direct = await f.job(3)
    await expect.poll(() => ui.ofType('agent.created').at(-1)?.sessionId).toBe(direct.sessionId)
    const next = await f.make()
    await f.start(next)
    expect((await f.ticket(next)).dispatch).toBe('waiting')
    direct.finish()
    const last = await f.job(4)
    await expect.poll(async () => (await f.ticket(next)).session?.sessionId).toBe(last.sessionId)
    expect(ui.ofType('error')).toEqual([])
  } finally {
    ui.ws.close()
  }
}, 20000)

test.each(['cancel', 'new run', 'session', 'new state'])('queued ticket release: %s', async (mode) => {
  const f = await fixture()
  await f.make('Auto')
  await f.job(1)
  const id = await f.make()
  const acquire = vi.spyOn(SessionLeases.prototype, 'acquire')
  const dispatch = vi.spyOn(TicketsService.prototype, 'dispatchState')
  onTestFinished(() => {
    acquire.mockRestore()
    dispatch.mockRestore()
  })
  await f.start(id)
  expect((await f.ticket(id)).dispatch).toBe('waiting')
  const result = acquire.mock.results.at(-1)
  const tickets = dispatch.mock.contexts.at(-1)
  if (result?.type !== 'return' || !(tickets instanceof TicketsService)) throw new Error('Missing queued pickup')
  const lease = result.value
  lease.release()
  // A newer event can land before the released waiter resumes.
  if (mode === 'new run') tickets.dispatchState(id, { runId: 'new', dispatch: 'waiting' })
  if (mode === 'session')
    tickets.dispatchState(id, { dispatch: 'waiting', session: { ...f.workspace, sessionId: 'new' } })
  if (mode === 'new state') tickets.dispatchState(id, { dispatch: 'blocked' })
  const before = tickets.find(id)
  await lease.ready
  if (mode === 'cancel') {
    // The pickup also looks up the folder, so it can notice the release a little later.
    await expect.poll(async () => (await f.ticket(id)).dispatch).toBe('failed')
    await f.start(id)
    expect((await f.ticket(id)).dispatch).toBe('waiting')
  } else expect(await f.ticket(id)).toEqual(before)
  expect(f.jobs).toHaveLength(1)
})
