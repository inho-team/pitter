import { execFileSync } from 'node:child_process'
import { Hono } from 'hono'
import { mountDelegation } from '../src/tasks/delegation.js'
import { TeamTurns } from '../src/tasks/team-turns.js'
import { EngineRouter } from '../src/hosts/engine-router.js'
import { randomUUID } from 'node:crypto'
import { teamService } from '../src/tasks/team-service.js'
import { AgentTeamLimits, CliTaskStart } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { CliMessages } from '../src/callers/cli-messages.js'
import { CliTasks } from '../src/tasks/cli-tasks.js'
import { TaskStore, taskView } from '../src/tasks/task-store.js'
import { agent, at, rig, wt } from './cli-fixture.js'

const quietRelay = {
  attach: async () => {},
  detachAll: () => {},
  state: () => ({ fence: 0, working: false }),
}

async function setup(parallel = false) {
  const sent: string[] = []
  const t = await rig(
    [
      {
        name: 'local',
        local: true,
        agents: [agent()],
        worktrees: [wt('/p/krill', { isMain: true }), ...Array.from({ length: 32 }, (_, i) => wt('/p/task-' + i))],
      },
    ],
    50,
    {
      sendToAgent: async (_, a) => {
        sent.push(a.id)
        return { sessionId: a.id, delivery: 'submitted' }
      },
    },
  )
  let index = 0
  const build = () => {
    const saved = new TaskStore(t.store)
    const tasks = new CliTasks(t.hosts, t.lookup, new CliMessages(t.hosts, t.lookup, t.deps, () => {}), t.deps, saved, {
      check() {},
      view: (x) => taskView(x, 'local', 'ok'),
      halt: async () => {
        throw Error()
      },
      wait: async () => {
        throw Error()
      },
    })
    const start = async (
      title: string,
      after?: string,
      me = 's1',
      nested = false,
      gate?: { question: string; options: string[] },
    ) =>
      (
        await tasks.start(
          {
            title,
            body: title,
            agent: 'codex',
            requestId: randomUUID(),
            group: 'release',
            ...(parallel ? { worktreeId: 'r1::/p/task-' + index++ } : {}),
            after,
            nested,
            gate,
            from: { me, here: at('/p/krill') },
          },
          t.lookup.local(),
        )
      ).task
    return { tasks, saved, start }
  }
  const localGit = async () => {
    execFileSync('git', ['init', '--quiet'], { cwd: t.dir })
    const data = await t.hosts.worktrees(t.ids[0]!)
    vi.spyOn(t.hosts, 'worktrees').mockResolvedValue({
      ...data,
      worktrees: data.worktrees.map((w) => ({ ...w, path: t.dir })),
    })
  }
  return {
    ...build(),
    localGit,
    deps: t.deps,
    store: t.store,
    build,
    sent,
    lookup: t.lookup,
    hosts: t.hosts,
    host: t.ids[0]!,
  }
}
test('a worker waits behind another request in the same tree and runs once after release', async () => {
  const t = await setup()
  const a = await t.start('first')
  const b = await t.start('second')
  expect(b.state).toBe('waiting')
  await t.tasks.schedule()
  expect(t.sent).toEqual([a.sessionId])
  t.saved.update(a.id, { state: 'done' })
  await Promise.all([t.tasks.schedule(), t.tasks.schedule()])
  expect(t.sent).toEqual([a.sessionId, b.sessionId])
})
test('queues review and repair until successful predecessors, even across restart', async () => {
  const t = await setup()
  const a = await t.start('implement'),
    b = await t.start('review', a.id),
    c = await t.start('repair', b.id)
  expect(t.sent).toEqual([a.sessionId])
  const { saved, tasks } = t.build()
  saved.update(a.id, { state: 'done' })
  await Promise.all([tasks.schedule(), tasks.schedule()])
  expect(t.sent).toEqual([a.sessionId, b.sessionId])
  saved.update(b.id, { state: 'done' })
  await tasks.schedule()
  expect(t.sent).toEqual([a.sessionId, b.sessionId, c.sessionId])
})
test('failure blocks downstream work without creating chats', async () => {
  const t = await setup()
  const a = await t.start('implement'),
    b = await t.start('review', a.id),
    c = await t.start('repair', b.id)
  t.saved.update(a.id, { state: 'not_done' })
  await t.tasks.schedule()
  expect([b, c].map((x) => t.saved.get(x.id)?.state)).toEqual(['blocked', 'blocked'])
  expect(t.sent).toHaveLength(1)
})
test('explicit delegation stops after one nested level', async () => {
  const t = await setup(true)
  const a = await t.start('implement')
  await expect(t.start('review', undefined, a.sessionId, true)).rejects.toMatchObject({ status: 403 })
  t.saved.setDelegation(t.host, 's1', { max: 6, depth: 2 })
  await expect(t.start('review', undefined, a.sessionId, true)).rejects.toMatchObject({ status: 403 })
  const next = await t.start('new assignment')
  await expect(t.start('review', undefined, next.sessionId)).rejects.toMatchObject({ status: 403 })
  const b = await t.start('review', undefined, next.sessionId, true)
  await expect(t.start('repair', undefined, b.sessionId, true)).rejects.toThrow()
})

test('a decision is versioned and never grants a permission', async () => {
  const t = await setup()
  const a = await t.start('select', undefined, 's1', false, { question: 'Which file?', options: ['a', 'b'] })
  await t.tasks.schedule()
  expect(t.sent).toHaveLength(0)
  await expect(t.tasks.decide(a.id, 'approve', 's1', t.lookup.local())).rejects.toThrow()
  await t.tasks.decide(a.id, 'a', 's1', t.lookup.local())
  await t.tasks.schedule()
  expect(t.sent).toHaveLength(1)
  await expect(t.tasks.decide(a.id, 'b', 's1', t.lookup.local())).rejects.toThrow()
})

test('waiting jobs count toward the limit and cancellation never starts their successors', async () => {
  const t = await setup()
  const first = await t.start('first')
  const b = await t.start('b', first.id)
  const c = await t.start('c', b.id)
  await t.start('d', c.id)
  await expect(t.start('e', c.id)).rejects.toThrow('four')
  await t.tasks.stop(b.id, {}, t.lookup.local())
  t.saved.update(first.id, { state: 'done' })
  await t.tasks.schedule()
  expect(t.sent).toHaveLength(1)
  expect(t.tasks.show(c.id).state).toBe('blocked')
})

test('a dependency must already exist and belong to the same group', async () => {
  const t = await setup()
  await expect(t.start('missing', 'tk_missing')).rejects.toThrow('earlier')
  const first = await t.start('first')
  t.saved.update(first.id, { group: 'elsewhere' })
  await expect(t.start('second', first.id)).rejects.toThrow('earlier')
  expect(t.sent).toHaveLength(1)
})

test('only the active worker can record a note and it survives a restart without a new turn', async () => {
  const t = await setup()
  const a = await t.start('implement')
  await expect(t.tasks.note(a.id, 'spoof', 'another', t.lookup.local())).rejects.toThrow()
  await t.tasks.note(a.id, 'checked', a.sessionId, t.lookup.local())
  expect(t.build().tasks.show(a.id).history).toMatchObject([{ text: 'checked' }])
  expect(t.sent).toHaveLength(1)
})

async function routed() {
  const t = await setup()
  const settings = {
    alert80: true,
    handoff: true,
    stopAt50: false,
    routing: {
      session: 90,
      weekly: 85,
      order: ['claude', 'codex'] as ('claude' | 'codex')[],
      consent: true,
      notify: true,
    },
  }
  const notices: string[] = []
  const router = (t.hosts.router = new EngineRouter(
    { summaries: () => [], capabilities: () => ['agent-session.permission-modes.v1'] },
    { available: () => ['claude', 'codex'], find: () => undefined },
    () => settings,
    () => {},
    (line) => notices.push(line),
  ))
  const usage = (usedPercent: number) =>
    router.set(t.host, [
      { engine: 'claude', status: 'ok', windows: [{ kind: 'session', usedPercent: 100 }] },
      { engine: 'codex', status: 'ok', updatedAt: Date.now(), windows: [{ kind: 'session', usedPercent }] },
    ])
  usage(10)
  const input = {
    requestId: randomUUID(),
    agent: 'claude',
    title: 'switch',
    body: 'review',
    from: { me: 's1', here: at('/p/krill') },
    gate: { question: 'target', options: ['a', 'b'] },
  }
  return { ...t, settings, usage, input, notices }
}
test('a gate does not authorize a provider change and queued switches recheck consent after restart', async () => {
  const t = await routed()
  const caller = t.lookup.local()
  await expect(t.tasks.start({ ...t.input, pinned: true }, caller)).rejects.toThrow('another engine')
  const { task } = await t.tasks.start(t.input, caller)
  expect(t.saved.get(task.id)).toMatchObject({ agent: 'codex', permissionMode: 'ask' })
  await expect(t.tasks.start({ ...t.input, pinned: true }, caller)).rejects.toThrow('differs')
  await t.tasks.decide(task.id, 'a', 's1', caller)
  t.settings.routing.consent = false
  await t.build().tasks.schedule()
  expect(t.sent).toEqual([])
  expect(t.notices).toEqual([])
})
test('queued switches announce once and retries cannot change providers implicitly', async () => {
  const t = await routed()
  const caller = t.lookup.local()
  const { task } = await t.tasks.start(t.input, caller)
  await t.tasks.decide(task.id, 'a', 's1', caller)
  await Promise.all([t.tasks.schedule(), t.tasks.schedule()])
  expect(t.notices).toHaveLength(1)
  t.saved.update(task.id, { state: 'done' })
  t.usage(100)
  await expect(t.tasks.retry(task.id, { requestId: randomUUID(), from: t.input.from }, caller)).rejects.toThrow(
    'another engine',
  )
  expect(t.sent).toHaveLength(1)
})
test('competing retries create only one replacement', async () => {
  const t = await setup()
  const a = await t.start('original')
  t.saved.update(a.id, { state: 'done' })
  const retry = () =>
    t.tasks.retry(a.id, { requestId: randomUUID(), from: { me: 's1', here: at('/p/krill') } }, t.lookup.local())
  const results = await Promise.allSettled([retry(), retry()])
  expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
  expect(t.sent).toHaveLength(2)
})

test('team startup fails closed when the repository base cannot be verified', async () => {
  const t = await setup()
  const a = await t.start('review')
  await t.localGit()
  vi.spyOn(t.deps, 'defaultBaseRef').mockResolvedValue(null)
  vi.stubEnv('PITTER_AGENT_TEAM', '1')
  const act = teamService(t.store, t.saved, t.tasks, t.lookup, t.hosts, t.deps, quietRelay).request!
  vi.unstubAllEnvs()
  const caller = t.lookup.local()
  await expect(act(caller, 's1', { op: 'start', members: [a.id], limits: AgentTeamLimits.parse({}) })).rejects.toThrow(
    /base branch/,
  )
  expect(await act(caller, 's1', { op: 'current' })).toEqual({ id: null })
})

test('a local lead connects two real task records, exchanges messages and retries an unconfirmed stop', async () => {
  const t = await setup(true)
  const a = await t.start('implement')
  const b = await t.start('review')
  const caller = t.lookup.local()
  await t.localGit()
  vi.stubEnv('PITTER_AGENT_TEAM', '1')
  const service = teamService(t.store, t.saved, t.tasks, t.lookup, t.hosts, t.deps, quietRelay)
  vi.unstubAllEnvs()
  const act = service.request!
  const start = { op: 'start' as const, members: [a.id, b.id], limits: AgentTeamLimits.parse({}) }
  await expect(act(caller, 'not-owner', start)).rejects.toThrow()
  await expect(act({ ...caller, local: false }, 's1', start)).rejects.toThrow()
  await act(caller, 's1', start)
  const current = await act(caller, a.sessionId, { op: 'current' })
  const id = String(current && 'id' in current ? current.id : '')
  await act(caller, 's1', { op: 'create', id, title: 'test', body: 'check' })
  await act(caller, a.sessionId, { op: 'claim', id, task: 1 })
  await act(caller, a.sessionId, { op: 'send', id, to: b.id, body: 'ready' })
  expect(await act(caller, b.sessionId, { op: 'inbox', id })).toMatchObject([{ from: a.id, body: 'ready' }])
  await expect(act(caller, b.sessionId, { op: 'stop', id })).rejects.toThrow()
  const halt = vi
    .spyOn(t.tasks, 'stop')
    .mockImplementation(async (task) => ({ outcome: 'unconfirmed', queued: false, task: t.tasks.show(task) }))
  await expect(act(caller, 's1', { op: 'stop', id })).rejects.toThrow()
  expect(halt).toHaveBeenCalledTimes(2)
  halt.mockImplementation(async (task) => ({ outcome: 'halted', queued: false, task: t.tasks.show(task) }))
  await expect(act(caller, undefined, { op: 'stop', id })).resolves.toMatchObject({ status: 'stopped' })
  expect(halt).toHaveBeenCalledTimes(4)
})

test('a stopped task record cannot hide pending member work on a team stop retry', async () => {
  const t = await setup()
  const a = await t.start('review')
  const caller = t.lookup.local()
  await t.localGit()
  vi.stubEnv('PITTER_AGENT_TEAM', '1')
  const act = teamService(t.store, t.saved, t.tasks, t.lookup, t.hosts, t.deps, quietRelay).request!
  vi.unstubAllEnvs()
  await act(caller, 's1', { op: 'start', members: [a.id], limits: AgentTeamLimits.parse({}) })
  const current = await act(caller, 's1', { op: 'current' })
  const id = String(current && 'id' in current ? current.id : '')
  t.saved.update(a.id, { state: 'halted' })
  const idle = { working: false, asks: 0, queued: 0, background: 0 }
  const cancel = vi.spyOn(t.deps, 'stopAgent')
  const load = vi.spyOn(t.deps, 'agentLoad')
  const stop = () => act(caller, undefined, { op: 'stop', id })
  for (const pending of [{ queued: 1 }, { working: true }, { queued: null }, { background: 1 }, { asks: 1 }]) {
    load.mockResolvedValueOnce({ ...idle, ...pending })
    await expect(stop()).rejects.toThrow(/confirm all stops/)
    await expect(act(caller, 's1', { op: 'list', id })).resolves.toMatchObject({ status: 'stopping' })
  }
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(cancel.mock.calls[0]?.[1]).toBe(a.sessionId)
  load.mockResolvedValueOnce(idle)
  await expect(stop()).resolves.toMatchObject({ status: 'stopped' })
})

test('owner settings persist, validate bounds, and cannot be set on a worker', async () => {
  const t = await setup()
  const app = new Hono()
  mountDelegation(app, t.saved, (host) => host === t.host)
  const set = (setting: unknown, id = 's1') =>
    app.request('/api/v1/task-board/delegation?hostId=' + t.host + '&sessionId=' + id, {
      method: 'PATCH',
      body: JSON.stringify({ setting }),
    })
  for (const max of [0, 13, 1.5]) expect((await set({ max, depth: 1 })).status).toBe(400)
  expect((await set({ max: 6, depth: 3 })).status).toBe(400)
  expect(await (await set({ max: 12, depth: 1 })).json()).toEqual({ setting: { max: 12, depth: 1 }, open: 0 })
  expect(t.build().saved.delegation({ hostId: t.host, sessionId: 's1', chat: true })).toEqual({ max: 12, depth: 1 })
  const first = await t.start('first')
  expect(first).toMatchObject({ delegationMax: 12, depth: 1 })
  expect((await set({ max: 12, depth: 2 }, first.sessionId)).status).toBe(403)
  expect(await (await set(null)).json()).toEqual({ setting: null, open: 1 })
  expect(t.saved.delegation({ hostId: t.host, sessionId: 's1', chat: true })).toBeNull()
})
test('a single owner budget covers simultaneous direct and nested assignments', async () => {
  const t = await setup(true)
  t.saved.setDelegation(t.host, 's1', { max: 6, depth: 2 })
  const first = await t.start('first')
  const batch = await Promise.allSettled(
    Array.from({ length: 9 }, (_, i) =>
      i % 2 ? t.start('direct') : t.start('nested', undefined, first.sessionId, true),
    ),
  )
  expect(batch.filter((r) => r.status === 'fulfilled')).toHaveLength(5)
  expect(t.sent).toHaveLength(6)
  await expect(t.start('overflow')).rejects.toMatchObject({ status: 403, message: expect.stringContaining(first.id) })
  await expect(t.start('overflow')).rejects.toThrow('pitter task drop')
  t.saved.setDelegation(t.host, 's1', { max: 1, depth: 1 })
  expect(t.tasks.show(first.id)).toMatchObject({ delegationMax: 6, depth: 2 })
  await expect(t.start('overflow')).rejects.toThrow('6/1')
  await expect(t.start('revoked', undefined, first.sessionId, true)).rejects.toThrow('cannot hand')
})

test('worker inputs cannot opt in and a limit belongs to a single host and chat', async () => {
  const t = await setup()
  const input = {
    requestId: randomUUID(),
    title: 'job',
    agent: 'codex',
    body: 'check',
    from: { me: 's1', here: at('/p/krill') },
  }
  expect(CliTaskStart.safeParse(input).success).toBe(true)
  for (const extra of [{ delegationMax: 12 }, { depth: 2 }, { delegation: { max: 12, depth: 2 } }])
    expect(CliTaskStart.safeParse({ ...input, ...extra }).success).toBe(false)
  t.saved.setDelegation(t.host, 's1', { max: 1, depth: 1 })
  expect(t.saved.delegation({ hostId: 'other', sessionId: 's1', chat: true })).toBeNull()
  expect(t.saved.delegation({ hostId: t.host, sessionId: 'other', chat: true })).toBeNull()
  const a = await t.start('only')
  await expect(t.start('more')).rejects.toMatchObject({ status: 403 })
  await expect(t.start('nested', undefined, a.sessionId, true)).rejects.toThrow('cannot hand')
  t.saved.update(a.id, { state: 'done' })
  const b = await t.start('replacement')
  await expect(
    t.tasks.retry(a.id, { requestId: randomUUID(), from: input.from }, t.lookup.local()),
  ).rejects.toMatchObject({ status: 403 })
  expect(t.sent).toEqual([a.sessionId, b.sessionId])
})

test.each(['turn change', 'new activity', 'stream loss', 'restart'])(
  'team stops on %s without another shared claim',
  async (reason) => {
    const t = await setup(true)
    const a = await t.start('implement')
    const b = await t.start('review')
    const { AgentRelay } = await import('../src/agents/agent-relay.js')
    const { fakeOrca } = await import('./fake-orca.js')
    const fake = fakeOrca()
    const relay = new AgentRelay({
      deps: fake.deps,
      connection: () => ({}),
      capabilities: () => ['agent-session.subscribe-installs-host.v1'],
      clientId: 'test',
      log: () => {},
    })
    const caller = t.lookup.local()
    await t.localGit()
    vi.stubEnv('PITTER_AGENT_TEAM', '1')
    const service = teamService(t.store, t.saved, t.tasks, t.lookup, t.hosts, t.deps, relay)
    vi.unstubAllEnvs()
    const halt = vi
      .spyOn(t.tasks, 'stop')
      .mockImplementation(async (id) => ({ outcome: 'halted', queued: false, task: t.tasks.show(id) }))
    const act = service.request!
    const start = await act(caller, 's1', {
      op: 'start',
      members: [a.id, b.id],
      limits: AgentTeamLimits.parse({ maxMemberTurns: 1 }),
    })
    const id = String(start && 'id' in start ? start.id : '')
    expect(fake.agentStreams).toHaveLength(2)
    const sink = fake.agentStreams[0]!.sink
    const page = { items: [], working: true, turnId: 'first', fence: 1 }
    sink.onPage(page)
    sink.onPage(page)
    sink.onBatch({ items: [], removed: [], working: true, turnId: 'first' })
    expect(halt).not.toHaveBeenCalled()
    if (reason === 'turn change') sink.onBatch({ items: [], removed: [], working: true, turnId: 'second' })
    if (reason === 'new activity') {
      sink.onBatch({ items: [], removed: [], working: false })
      sink.onBatch({ items: [], removed: [], working: true })
    }
    if (reason === 'stream loss') sink.onEnd({ reason: 'end' })
    if (reason === 'restart') service.start()
    await expect.poll(async () => await act(caller, 's1', { op: 'list', id })).toMatchObject({ status: 'stopped' })
    expect(halt.mock.calls.map(([task]) => task).sort()).toEqual([a.id, b.id].sort())
    await service.close()
    expect(fake.agentStreams.every((s) => s.closed)).toBe(true)
  },
)

test('a missing team stream stops the run even when attach never rejects', async () => {
  vi.useFakeTimers()
  try {
    const turns = new TeamTurns(quietRelay)
    const stop = vi.fn(() => turns.detach('run'))
    turns.watch('run', 'host', ['session'], 1, stop)
    await vi.advanceTimersByTimeAsync(15000)
    expect(stop).toHaveBeenCalledOnce()
    turns.watch('another', 'host', ['other'], 1, stop)
    turns.detach('another')
    await vi.advanceTimersByTimeAsync(15000)
    expect(stop).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
