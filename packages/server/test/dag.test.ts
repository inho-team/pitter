import { DEFAULT_PERSONALITY, type DagRun, type DagTaskInput, type Member } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { tempStore } from './temp-store.js'
import { WorkflowEngine, type EngineOptions, type Allowance } from '../src/workflows/workflow-engine.js'
import { WorkflowsService } from '../src/workflows/workflows.js'

const spec = (id: string, ...dependsOn: string[]) => ({ id, title: id, prompt: id, dependsOn })
async function rig(tasks: DagTaskInput[], verification = JSON.stringify({ pass: true, summary: 'Passed' })) {
  const store = tempStore()
  const owners = { member: () => ({}), team: () => ({ workflow: 'blank' as const, memberIds: [] }), people: () => [] }
  const workflows = new WorkflowsService(store, owners)
  const w = workflows.ensure('member', 'm').workflows[0]!
  const member: Member = {
    id: 'm',
    name: 'M',
    role: '',
    color: 'red',
    instructions: '',
    engine: 'codex',
    personality: DEFAULT_PERSONALITY,
    createdAt: 0,
    session: { hostId: 'h', worktreeId: 'tree', sessionId: 'original' },
  }
  const jobs: { signal: AbortSignal; resolve: (v: string) => void; prompt: string }[] = []
  let gate: Allowance = 'ok'
  let now = 0
  const options: EngineOptions = {
    workflows,
    teams: { snapshot: () => ({ members: [member], teams: [] }) },
    tickets: { find: vi.fn(), patch: vi.fn() },
    agents: { dispatch: vi.fn(), status: vi.fn() },
    allowance: (host) => (host === 'paused' ? 'paused' : gate),
    newId: () => 'run',
    now: () => now,
    log: vi.fn(),
    fetch,
    chat: vi.fn().mockResolvedValueOnce(JSON.stringify(tasks)).mockResolvedValue(verification),
    work: async (_m, _ref, prompt, signal, update) =>
      new Promise((resolve) => {
        jobs.push({ resolve, prompt, signal })
        update('session' + jobs.length, false)
      }),
  }
  const engine = new WorkflowEngine(options)
  const id = engine.dag.plan(w.id, 'brief')
  const run = () => workflows.run(id) as DagRun
  await vi.waitFor(() => expect(run().phase).toBe('draft'))
  const start = () => engine.dag.action(id, { action: 'start', tasks })
  const action = (taskId: string, action: 'retry' | 'stop' | 'skip') => engine.dag.action(id, { action, taskId })
  const tick = (allow: Allowance, time = 0) => {
    now = time
    gate = allow
    engine.tick(now)
  }
  const restart = () => {
    const db = new WorkflowsService(store, owners)
    const other = new WorkflowEngine({ ...options, workflows: db })
    other.recover()
    other.tick(now)
    return db.run(id) as DagRun
  }
  return { run, start, action, jobs, tick, engine, id, restart }
}
const flush = () => new Promise((resolve) => setImmediate(resolve))
test('four workers, independent progress, gate, failure, retry and skip without replay', async () => {
  const r = await rig([spec('a'), spec('b'), spec('c'), spec('d'), spec('e'), spec('f', 'a'), spec('g', 'b')])
  r.tick('paused')
  r.start()
  await flush()
  expect(r.jobs).toHaveLength(0)
  r.tick('ok')
  await flush()
  expect(r.jobs).toHaveLength(4)
  expect(new Set(r.run().sessions?.map((s) => s.sessionId)).size).toBe(4)
  r.tick('full')
  r.jobs[0]!.resolve('')
  r.jobs[1]!.resolve('result b')
  await flush()
  expect(r.jobs).toHaveLength(4)
  r.tick('ok')
  await flush()
  expect(r.jobs).toHaveLength(6)
  expect(r.run().status).toBe('waiting')
  expect(r.run().tasks[5]?.state).toBe('waiting')
  expect(r.jobs[5]?.prompt).toContain('result b')
  expect(() => r.action('b', 'retry')).toThrow()
  r.action('a', 'skip')
  r.jobs.slice(2).forEach((j) => j.resolve('pass'))
  await flush()
  expect(r.jobs).toHaveLength(7)
  r.action('f', 'stop')
  expect(r.jobs[6]!.signal.aborted).toBe(true)
  r.action('f', 'retry')
  r.jobs[6]!.resolve('late')
  await flush()
  expect(r.run().tasks[5]?.state).toBe('working')
  r.jobs[7]!.resolve('ok')
  await flush()
  expect(r.run()).toMatchObject({ status: 'done', replies: [{ text: 'Passed' }] })
  expect(r.jobs).toHaveLength(8)
})
test('recovery does not dispatch, cancellation aborts all and ignores late reports', async () => {
  const r = await rig([spec('a'), spec('b'), spec('c', 'b')])
  r.start()
  await flush()
  expect(r.restart()).toMatchObject({
    status: 'waiting',
    phase: 'paused',
    tasks: [{ state: 'failed' }, { state: 'failed' }, { state: 'waiting' }],
  })
  await flush()
  expect(r.jobs).toHaveLength(2)
  r.engine.cancel(r.id)
  for (const j of r.jobs) {
    expect(j.signal.aborted).toBe(true)
    j.resolve('late')
  }
  await flush()
  expect(r.run()).toMatchObject({ status: 'canceled', phase: 'closed' })
  expect(r.run().tasks.every((t) => t.state === 'stopped')).toBe(true)
  expect(() => r.action('a', 'retry')).toThrow()
})
test('timeout aborts work and does not unlock dependent tasks', async () => {
  const r = await rig([spec('a'), spec('b', 'a')])
  r.start()
  await flush()
  r.tick('ok', 31 * 60_000)
  expect(r.jobs[0]!.signal.aborted).toBe(true)
  expect(r.run()).toMatchObject({ status: 'waiting', tasks: [{ state: 'failed' }, { state: 'waiting' }] })
})

test('server checks only reported paths present in Git status', async () => {
  const { dagEvidence } = await import('../src/workflows/dag-evidence.js')
  const diff = vi.fn(async () => ({ kind: 'text', original: 'same\nold', modified: 'same\nnew' }))
  const git = {
    status: async () => ({
      changes: [
        { path: 'other', area: 'unstaged' },
        { path: 'task.ts', area: 'staged' },
      ],
    }),
    diff,
  }
  const evidence = dagEvidence(() => ({
    conn: undefined,
    git: git as unknown as ReturnType<Parameters<typeof dagEvidence>[0]>['git'],
  }))
  const out = await evidence({ hostId: 'h', worktreeId: 'tree' }, 'OK\nDAG_FILES: ["task.ts","../other"]')
  expect(diff).toHaveBeenCalledExactlyOnceWith(undefined, 'tree', 'task.ts', true)
  expect(out).toContain('-old\n+new')
  expect(out).not.toContain('same')
})

test('an override uses its own host gate and does not block other worktrees', async () => {
  const tasks = [spec('a'), spec('b')]
  const r = await rig(tasks)
  r.engine.dag.action(r.id, {
    action: 'start',
    tasks,
    overrides: [{ taskId: 'a', space: { hostId: 'paused', worktreeId: 'isolated' } }],
  })
  await flush()
  expect(r.run()).toMatchObject({
    status: 'waiting',
    tasks: [
      { state: 'waiting', hostId: 'paused', worktreeId: 'isolated' },
      { state: 'working', hostId: 'h' },
    ],
  })
  expect(r.jobs).toHaveLength(1)
  r.engine.cancel(r.id)
})

test('cancel route stops every isolated channel session using conversationStop', async () => {
  const { startTestServer } = await import('./helpers.js')
  const tasks = [spec('a'), spec('b'), spec('c'), spec('d')]
  const mock = vi
    .spyOn(await import('../src/channels/channel-chat.js'), 'chat')
    .mockResolvedValue(JSON.stringify(tasks))
  const opened: string[] = [],
    stopped: string[] = []
  const hold = Promise.withResolvers<void>()
  const { server, auth } = await startTestServer({
    createEmptyAgentSession: async (_c, a) => {
      opened.push(a.sessionId)
    },
    sendToAgent: async (_c, a) => ({ sessionId: a.id, delivery: 'submitted' }),
    waitForAgent: async () => {
      await hold.promise
      return { status: 'done', outcome: 'success', shared: false }
    },
    stopAgent: async (_c, id, _fence, how) => {
      if (how?.conversationStop) stopped.push(id)
    },
  })
  try {
    const call = async <T>(path: string, body?: unknown): Promise<T> => {
      const response = await fetch(server.url + '/api/v1/' + path, {
        headers: { ...auth, 'content-type': 'application/json' },
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      })
      expect(response.status).toBe(200)
      return (await response.json()) as T
    }
    const { id: hostId } = await call<{ id: string }>('hosts', { name: 'test', pairingCode: 'orca://pair?x' })
    const { members } = await call<{ members: Member[] }>('members', { name: 'Test', engine: 'codex' })
    const { workflows } = await call<{ workflows: { id: string }[] }>('workflows/ensure', {
      scope: 'member',
      ownerId: members[0]!.id,
    })
    const { tickets } = await call<{ tickets: { id: string }[] }>('tickets', { title: 'DAG' })
    const { runs } = await call<{ runs: DagRun[] }>('workflows/' + workflows[0]!.id + '/dag', {
      brief: 'Test',
      ticket: 'PIT-1',
    })
    expect(runs[0]?.ticketId).toBe(tickets[0]?.id)
    expect((await call<{ tickets: { status: string }[] }>('tickets')).tickets[0]?.status).toBe('progress')
    const path = 'runs/' + runs[0]!.id
    await vi.waitFor(async () => expect((await call<{ runs: DagRun[] }>('workflows')).runs[0]?.phase).toBe('draft'))
    await call(path + '/dag', {
      action: 'start',
      tasks,
      space: { hostId, worktreeId: 'test-tree' },
      overrides: tasks.map((t) => ({ taskId: t.id, space: { hostId, worktreeId: 'test-' + t.id } })),
    })
    await vi.waitFor(() => expect(opened).toHaveLength(4))
    const result = await call<{ runs: DagRun[] }>(path + '/cancel', {})
    expect(result.runs[0]?.status).toBe('canceled')
    const after = await call<{ tickets: { status: string; comments: { body: string }[] }[] }>('tickets')
    expect(after.tickets[0]).toMatchObject({ status: 'progress', comments: [{ body: 'Work was canceled.' }] })
    expect(stopped.sort()).toEqual(opened.sort())
  } finally {
    hold.resolve()
    mock.mockRestore()
    await server.close()
  }
})

test.each(['not JSON', '{}'])(
  'invalid verification pauses without publishing raw parser errors (%s)',
  async (verification) => {
    const r = await rig([spec('a')], verification)
    r.start()
    await flush()
    r.jobs[0]!.resolve('checked')
    await flush()
    expect(r.run()).toMatchObject({
      phase: 'paused',
      status: 'waiting',
      error: 'The agent returned an invalid verification result. Try verification again.',
    })
    expect(r.run().replies).toBeUndefined()
  },
)

test.each(['[STOP]', '[중단]'])('does not run dependent tasks after %s', async (marker) => {
  const r = await rig([spec('a'), spec('b', 'a')])
  r.start()
  await flush()
  r.jobs[0]!.resolve(marker + '\nIncomplete')
  await flush()
  expect(r.run().tasks[0]?.state).toBe('failed')
  expect(r.jobs).toHaveLength(1)
})
