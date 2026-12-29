import { randomUUID } from 'node:crypto'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Ticket, CliTask, ChannelSnapshot } from '@pitter/protocol'
import { expect, test, vi, onTestFinished } from 'vitest'
import { SessionLeases } from '../src/app/session-leases.js'
import { TicketsService } from '../src/teams/tickets.js'
import { startPitterServer } from '../src/index.js'
import type { OpenAgent } from '../src/orca/client.js'
import { screen, TOKEN } from './helpers.js'
import { fakeOrca } from './fake-orca.js'

async function fixture(failed = false, uncertain = false) {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-dispatch-'))
  const token = TOKEN
  const open: OpenAgent[] = []
  const launches: string[] = []
  let tick = 0
  let server: Awaited<ReturnType<typeof startPitterServer>>
  let fake: ReturnType<typeof fakeOrca>
  const now = Date.now
  let offset = 0
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + offset)
  onTestFinished(async () => {
    clock.mockRestore()
    await server?.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  async function boot() {
    fake = fakeOrca({
      waitForAgent: async () =>
        uncertain
          ? { status: 'unproven', reason: 'receipt_unavailable' }
          : { status: 'done', outcome: 'success', shared: false },
      readAgent: async () => ({
        kind: 'chat',
        limited: false,
        entries: [
          {
            kind: 'message',
            role: 'assistant',
            shortened: false,
            text: 'pitter: ' + (failed ? '\ubabb ' : '') + '\ub05d\ub0c4',
          },
        ],
      }),
      listOpenAgents: async () => ({ agents: open, truncated: false }),
      createAgentSession: async (_, q) => {
        launches.push(q.worktreeId)
        return { sessionId: 'session-' + launches.length, fence: 1 }
      },
    })
    server = await startPitterServer({ dataDir, sessionToken: token, port: 0, orca: fake.deps, log: () => {} })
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
  const { id: hostId } = await request<{ id: string }>('hosts', { name: 'local', pairingCode: 'orca://pair?test' })
  const workspace = { hostId, worktreeId: 'wt-1' }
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
  const sink = () => fake.statusSubs.at(-1)!.sink
  const status = (state: OpenAgent['status'], sessionId = 'session-1') => ({
    ...workspace,
    sessionId,
    agent: 'claude',
    status: state,
    title: 'Local',
    updatedAt: ++tick,
  })
  const expose = (sessionId?: string) => {
    const agent = status('working', sessionId)
    open[0] = { ...agent, kind: 'chat', repo: 'repo', workspace: 'local', lastMessage: null }
    return agent
  }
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
  function reconnect(empty: boolean) {
    const agent = expose()
    const c = fake.conns.at(-1)!,
      state = c.state,
      old = sink()
    fake.disconnect('test connection loss')
    old.onStatus(status('idle'))
    offset += 45000
    c.state = state
    c.emit('state', state)
    expect(sink()).not.toBe(old)
    sink().onSnapshot(empty ? [] : [agent])
  }
  return {
    advance: (ms: number) => {
      offset += ms
    },
    phone: () => screen(server.url),
    enableLaunch: () =>
      Object.assign(fake.conns[0]!.state, { capabilities: ['agent.launch.v2', 'agent.launch.surface.v1'] }),
    workspace,
    member,
    team,
    request,
    sink,
    status,
    expose,
    ticket,
    make,
    start,
    restart,
    reconnect,
    launches,
    open,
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
  const { sink, status, ticket, make, start, restart, launches, request } = f
  const flow = mode.startsWith('flow')
  if (flow) await workflow(f)
  const first = await make(flow ? 'flow' : 'Auto')
  const one = await ticket(first)
  if (flow) expect(one.runId).toBeTruthy()
  else expect(one.status).toBe('progress')
  expect(launches).toEqual(['wt-1'])
  sink().onSnapshot([status('working')])
  const next = await make()
  if (mode === 'restart-queued') {
    await start(next)
    expect((await ticket(next)).dispatch).toBe('waiting')
    await restart()
    expect((await ticket(next)).dispatch).toBe('failed')
    sink().onSnapshot([status('working')])
    expect(launches).toHaveLength(1)
  }
  if (mode.startsWith('flow-cancel')) await request('runs/' + one.runId + '/cancel', {})
  if (mode.endsWith('restart')) {
    await restart()
    sink().onSnapshot([status('working')])
  }
  await start(next)
  expect((await ticket(next)).dispatch).toBe('waiting')
  if (mode.endsWith('reconnect') || mode === 'empty-snapshot') {
    f.reconnect(mode === 'empty-snapshot')
    expect((await ticket(next)).dispatch).toBe('waiting')
    sink().onSnapshot([status('attention')])
    expect((await ticket(next)).dispatch).toBe('waiting')
  }
  if (mode === 'queued-change')
    await request('tickets/' + next, { workspace: { ...f.workspace, worktreeId: 'different' } }, 'PATCH')
  expect(launches).toHaveLength(1)
  sink().onStatus(status('idle'))
  let target = next
  if (mode === 'queued-change') {
    expect((await ticket(next)).dispatch).toBe('failed')
    expect(launches).toHaveLength(1)
    target = await make()
    await start(target)
  }
  expect(await ticket(target)).toMatchObject({ session: { sessionId: 'session-2' }, status: 'progress' })
  expect(launches).toEqual(['wt-1', 'wt-1'])
})

test.each(['cli-drop', 'cli-drop-restart', 'cli-done', 'cli-failed', 'cli-done-restart'])(
  'CLI to ticket handoff: %s',
  async (mode) => {
    const { request, make, start, ticket, sink, restart, expose, status, open, launches } = await fixture(
      mode === 'cli-failed',
    )
    await make()
    const requestId = randomUUID()
    const agent = expose('krill-' + requestId)
    const { started } = await request<{ started: { task: CliTask } }>(
      'tasks',
      {
        requestId,
        title: 'local',
        body: 'local check',
        ticket: 'PIT-1',
        worktreeId: 'wt-1',
        agent: 'claude',
        from: { here: { cwd: '/p/krill', real: '/p/krill' } },
      },
      'POST',
      true,
    )
    expect(started.task).toMatchObject({ state: 'working', ticket: 'PIT-1' })
    const path = 'tasks/' + started.task.id
    sink().onSnapshot([agent])
    if (mode.includes('drop')) await request(path + '/drop', {}, 'POST', true)
    if (mode.endsWith('restart')) {
      await restart()
      sink().onSnapshot([agent])
    }
    const next = await make()
    await start(next)
    expect((await ticket(next)).dispatch).toBe('waiting')
    expect(launches).toHaveLength(0)
    const idle = status('idle', agent.sessionId)
    Object.assign(open[0]!, idle)
    sink().onStatus(idle)
    expect((await ticket(next)).session?.sessionId).toBe('session-1')
    expect(launches).toEqual(['wt-1'])
    const { task } = await request<{ task: CliTask }>(path, undefined, 'GET', true)
    expect(task.state).toBe(mode.includes('drop') ? 'dropped' : mode === 'cli-failed' ? 'not_done' : 'done')
  },
)

test.each(['idle', 'restart', 'gone'])('a missing channel receipt keeps the common queue locked: %s', async (mode) => {
  const f = await fixture(false, true)
  const { member, workspace, request, sink, status } = f
  const channels = (body?: unknown) => request<ChannelSnapshot>('channels', body)
  const room = { name: 'Work', leadId: member.id, participants: [{ memberId: member.id, ref: workspace }] }
  const roomId = (await channels({ kind: 'room', room })).rooms[0]!.id
  await channels({ kind: 'post', id: randomUUID(), roomId, text: 'Edit files' })
  const channel = (await channels()).runs[0]!
  expect(channel.state).toBe('unknown')
  expect(channel.sessionId).toBeTruthy()
  if (mode === 'restart') await f.restart()
  sink().onSnapshot([status('working', channel.sessionId)])
  await runQueuedChain(f, channel.sessionId!, mode, 0)
})

test('a direct chat releases its waiting workflow, worker and ticket in order', async () => {
  const f = await fixture()
  const ui = await f.phone()
  try {
    ui.send({ type: 'agent.create', ...f.workspace, agent: 'claude', reqId: 'one', text: 'Review' })
    await expect.poll(() => ui.ofType('agent.created')).toHaveLength(1)
    f.sink().onSnapshot([f.status('working')])
    await runQueuedChain(f, 'session-1', 'idle', 1)
  } finally {
    ui.ws.close()
  }
})

async function runQueuedChain(f: Awaited<ReturnType<typeof fixture>>, previous: string, mode: string, offset: number) {
  const { workspace, request, sink, status, make, ticket, start, launches } = f
  await workflow(f)
  const flow = await ticket(await make('flow'))
  expect(flow.runId).toBeTruthy()
  expect(launches).toHaveLength(offset)
  const requestId = randomUUID()
  const worker = f.expose('krill-' + requestId)
  const { started } = await request<{ started: { task: CliTask } }>(
    'tasks',
    {
      requestId,
      title: 'worker',
      body: 'edit',
      worktreeId: workspace.worktreeId,
      agent: 'claude',
      from: { here: { cwd: '/p/krill', real: '/p/krill' } },
    },
    'POST',
    true,
  )
  expect(started.task.state).toBe('waiting')
  const next = await make()
  await start(next)
  expect((await ticket(next)).dispatch).toBe('waiting')
  if (mode === 'gone') {
    sink().onSnapshot([])
    f.advance(29000)
    sink().onSnapshot([])
    expect(launches).toHaveLength(offset)
    f.advance(1001)
    sink().onSnapshot([])
  } else sink().onStatus(status('idle', previous))
  await vi.waitFor(() => expect(launches).toHaveLength(offset + 1))
  sink().onStatus(status('working', 'session-' + (offset + 1)))
  await request('runs/' + flow.runId + '/cancel', {})
  const task = async () => (await request<{ task: CliTask }>('tasks/' + started.task.id, undefined, 'GET', true)).task
  expect((await task()).state).toBe('waiting')
  sink().onStatus(status('idle', 'session-' + (offset + 1)))
  await vi.waitFor(async () => expect((await task()).state).toBe('working'))
  sink().onStatus(worker)
  expect((await ticket(next)).dispatch).toBe('waiting')
  const idle = status('idle', worker.sessionId)
  Object.assign(f.open[0]!, idle)
  sink().onStatus(idle)
  await vi.waitFor(async () => expect((await ticket(next)).session?.sessionId).toBe('session-' + (offset + 2)))
  expect(launches).toEqual(Array(offset + 2).fill('wt-1'))
}

test('a direct chat holds its worktree through attention and a server restart', async () => {
  const f = await fixture()
  const ui = await f.phone()
  ui.send({ type: 'agent.create', ...f.workspace, agent: 'claude', reqId: 'one', text: 'Review' })
  await expect.poll(() => ui.ofType('agent.created')).toHaveLength(1)
  f.sink().onSnapshot([f.status('working')])
  ui.ws.close()
  await f.restart()
  f.sink().onSnapshot([f.status('attention')])
  const id = await f.make()
  await f.start(id)
  expect((await f.ticket(id)).dispatch).toBe('waiting')
  expect(f.launches).toHaveLength(1)
  f.sink().onStatus(f.status('idle'))
  await vi.waitFor(async () => expect((await f.ticket(id)).session?.sessionId).toBe('session-2'))
})

test.each(['agent.create', 'agent.launchTerminal', 'agent.startTerminal'] as const)(
  'a direct %s waits for a ticket but never blocks unrelated folders',
  async (type) => {
    const f = await fixture()
    await f.make('Auto')
    f.sink().onSnapshot([f.status('working')])
    const ui = await f.phone()
    try {
      await expect.poll(() => ui.ofType('agents.changed').some((m) => m.available.includes('codex'))).toBe(true)
      f.enableLaunch()
      const req = { ...f.workspace, agent: 'codex' as const, reqId: 'behind' }
      if (type === 'agent.startTerminal') ui.send({ ...req, type })
      else ui.send({ ...req, type, text: 'Review' })
      ui.send({ ...req, type: 'agent.create', reqId: 'other', worktreeId: 'wt-2', text: 'Independent' })
      await expect.poll(() => ui.ofType('agent.created').some((m) => m.reqId === 'other')).toBe(true)
      const results = () =>
        [
          ...ui.ofType('agent.created'),
          ...ui.ofType('agent.terminalLaunched'),
          ...ui.ofType('agent.terminalOpened'),
          ...ui.ofType('error'),
        ].filter((m) => m.reqId === 'behind')
      expect(results()).toHaveLength(0)
      f.sink().onStatus(f.status('idle'))
      await expect.poll(results).toHaveLength(1)
      expect(results()[0]?.type).toBe(
        type === 'agent.create'
          ? 'agent.created'
          : type === 'agent.launchTerminal'
            ? 'agent.terminalLaunched'
            : 'agent.terminalOpened',
      )
    } finally {
      ui.ws.close()
    }
  },
)

test.each(['cancel', 'new run', 'session', 'new state'])('queued ticket release: %s', async (mode) => {
  const f = await fixture()
  await f.make('Auto')
  f.sink().onSnapshot([f.status('working')])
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
    expect((await f.ticket(id)).dispatch).toBe('failed')
    await f.start(id)
    expect((await f.ticket(id)).dispatch).toBe('waiting')
  } else expect(await f.ticket(id)).toEqual(before)
  expect(f.launches).toEqual(['wt-1'])
})
