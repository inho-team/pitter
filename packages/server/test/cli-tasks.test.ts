import { OrcaRpcError, SendRefused } from '../src/orca/client.js'
import { expect, test } from 'vitest'
import { firstText } from '../src/tasks/task-text.js'
import { agent, at as folder, failure, from as remote, wt } from './cli-fixture.js'
import {
  uuid,
  ID,
  TASK,
  me,
  mac,
  mini,
  q,
  fresh,
  sender,
  lost,
  setup,
  efforts,
  withEffort,
} from './cli-tasks-fixture.js'

test('starts in the current worktree when no place is given', async () => {
  const t = await setup()
  const r = await t.start({ ...q, model: 'm1' })
  expect(r).toMatchObject({
    tell: 'chat',
    left: 0,
    setupSkipped: false,
    baseChanged: false,
    task: { id: TASK, state: 'working', sessionId: `krill-${ID}`, worktreeId: 'r1::/p/krill', made: false },
  })
  expect(t.made).toEqual([])
  expect(t.chats).toEqual([
    { host: 0, sessionId: `krill-${ID}`, worktreeId: 'r1::/p/krill', agent: 'codex', model: 'm1' },
  ])
  const text = firstText({ sender, id: TASK, title: q.title, body: q.body, profile: { id: 'gpt', version: 1 } })
  expect(t.sent).toEqual([{ host: 0, id: `krill-${ID}`, text, requestId: ID }])
  expect(t.checked).toEqual([TASK])
})

test('a new worktree branches from the repository and branch of the calling worktree and tells how many changes are left out', async () => {
  const t = await setup()
  const change = (path: string, area: 'staged' | 'unstaged') => ({ path, status: 'M' as const, area })
  const status = t.deps.git.status
  t.deps.git.status = async (c, id) => ({
    ...(await status(c, id)),
    changes: [change('a', 'staged'), change('a', 'unstaged'), change('b', 'unstaged')],
  })
  const r = await t.start(fresh)
  expect(t.made).toEqual([
    { host: 0, repoId: 'r1', name: 'fix-login', baseBranch: 'feat', requestId: ID, replay: false },
  ])
  expect(r).toMatchObject({ left: 2, task: { worktreeId: 'r1::/p/fix-login', made: true } })
  expect(t.chats[0]!.worktreeId).toBe('r1::/p/fix-login')
})

test('reports null and goes on when the changes cannot be counted', async () => {
  const t = await setup()
  t.deps.git.status = async () => {
    throw new Error('x')
  }
  expect((await t.start(fresh)).left).toBeNull()
})

test('asks for --base and creates nothing when there is no branch', async () => {
  const t = await setup([mac({ worktrees: [wt('/p/krill', { branch: '' })] })])
  expect(await failure(t.start(fresh))).toEqual({
    status: 400,
    message: 'This worktree has no branch. Set the base with --base.',
  })
  expect([t.made, t.saved.all()]).toEqual([[], []])
  await t.start({ ...q, fresh: { name: 'fix', base: 'main' } })
  expect(t.made).toMatchObject([{ baseBranch: 'main' }])
})

test('creates on another device when --from is on that device', async () => {
  const t = await setup([mac(), mini()])
  await t.start({ ...q, fresh: { name: 'fix', from: 'r1::/m/krill' } })
  expect(t.made).toMatchObject([{ host: 1, baseBranch: 'main' }])
  expect(t.chats).toMatchObject([{ host: 1 }])
  expect(t.sent).toMatchObject([{ host: 1 }])
})

test('cannot hand out work while doing handed-out work, and can again when it is done', async () => {
  const t = await setup()
  await t.start()
  const child = { ...q, requestId: uuid(2), from: { ...q.from, me: `krill-${ID}` } }
  expect(await failure(t.start(child))).toEqual({
    status: 403,
    message: 'You cannot hand work to another agent while doing work that was handed to you.',
  })
  t.saved.update(TASK, { state: 'done' })
  await t.start(child)
  expect(t.chats).toHaveLength(2)
})

test('one chat hands out at most four at a time (even when called all at once)', async () => {
  const t = await setup([mac({ agents: [me, agent({ sessionId: 'other' })] })])
  const all = await Promise.allSettled([1, 2, 3, 4, 5].map((n) => t.start({ ...q, requestId: uuid(n) })))
  expect(all.filter((r) => r.status === 'rejected')).toHaveLength(1)
  expect(await failure(t.start({ ...q, requestId: uuid(6) }))).toEqual({
    status: 403,
    message:
      'Up to four tasks can be handed out at the same time. Check on finished ones, or clear them with pitter task drop.',
  })
  await t.start({ ...q, requestId: uuid(7), from: { ...q.from, me: 'other' } })
  t.saved.update(t.saved.all()[0]!.id, { state: 'dropped' })
  await t.start({ ...q, requestId: uuid(8) })
})

test('says it cannot be told by chat when it is a terminal agent or does not know its own ID', async () => {
  const t = await setup([mac({ agents: [agent({ sessionId: 'me', kind: 'terminal' })] })])
  expect((await t.start()).tell).toBe('wait')
  expect((await t.start({ ...q, requestId: uuid(2), from: { here: q.from.here } })).tell).toBe('wait')
})

test('a device without permission cannot hand work to another device', async () => {
  const t = await setup([mac(), mini()])
  const far = { ...fresh, fresh: { name: 'x', from: 'r1::/p/krill' }, from: { here: folder('/m/krill') } }
  expect(await failure(t.start(far, remote(t.ids[1]!)))).toMatchObject({ status: 403 })
  expect([t.made, t.chats, t.saved.all()]).toEqual([[], [], []])
  await t.start(far, remote(t.ids[1]!, true))
  expect(t.made).toHaveLength(1)
})

test('leaves nothing when the worktree cannot be created', async () => {
  const t = await setup([mac()], {
    createWorktree: async () => {
      throw new OrcaRpcError('worktree.create', 'runtime_error', 'already exists')
    },
  })
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(502)
  expect(f.message).toContain('Could not create the worktree')
  expect([t.chats, t.saved.all()]).toEqual([[], []])
})

test('when the chat cannot be created, names the worktree, and calling again continues in the same one', async () => {
  let broken = true
  const t = await setup()
  const create = t.deps.createEmptyAgentSession
  t.deps.createEmptyAgentSession = async (c, a) => {
    if (broken) throw new OrcaRpcError('agentSession.create', 'x', 'not allowed')
    await create(c, a)
  }
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(502)
  expect(f.message).toContain('r1::/p/fix-login')
  expect(f.message).toContain(`--retry ${ID}`)
  broken = false
  expect((await t.start(fresh)).task).toMatchObject({ state: 'working', worktreeId: 'r1::/p/fix-login' })
  expect(t.made).toHaveLength(1)
  expect(t.chats).toHaveLength(1)
})

test('when it keeps failing, tells how to hand the work out again with the worktree that was made', async () => {
  const t = await setup([mac()], {
    createEmptyAgentSession: async () => {
      throw new OrcaRpcError('agentSession.create', 'x', 'not allowed')
    },
  })
  const f = await failure(t.start(fresh))
  expect(f.message).toContain(`pitter task drop ${TASK}`)
  expect(f.message).toContain('--worktree "r1::/p/fix-login"')
})

test('refuses an unknown agent before creating a worktree', async () => {
  const t = await setup()
  expect(await failure(t.start({ ...fresh, agent: 'codxe' }))).toEqual({
    status: 400,
    message: 'mac has no such agent: codxe. Available: claude, codex, pi',
  })
  expect([t.made, t.chats, t.saved.all()]).toEqual([[], [], []])
})

test('a refused first text is sent with a new ID when called again', async () => {
  const t = await setup()
  const send = t.deps.sendToAgent
  t.deps.sendToAgent = async (c, a) => {
    await send(c, a)
    throw new SendRefused('agent.send', 'agent_session_busy', 'not now')
  }
  const f = await failure(t.start())
  expect(f).toMatchObject({ status: 502 })
  expect(f.message).toContain(`--retry ${ID}`)
  t.deps.sendToAgent = send
  expect((await t.start()).task.state).toBe('working')
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]!.text).toBe(t.sent[0]!.text)
  expect(t.sent[1]!.requestId).not.toBe(ID)
  expect(t.saved.get(TASK)!.round).toMatchObject({ requestId: ID, sendId: t.sent[1]!.requestId, sent: true })
})

test('leaves nothing when the chat cannot be created in an existing worktree', async () => {
  const t = await setup([mac()], {
    createEmptyAgentSession: async () => {
      throw new OrcaRpcError('agentSession.create', 'x', 'not allowed')
    },
  })
  expect((await failure(t.start())).status).toBe(502)
  expect(t.saved.all()).toEqual([])
})

test('when the result of the worktree is unknown, only checks the record, and creates nothing new without a record', async () => {
  const replays: boolean[] = []
  const t = await setup([mac()], {
    createWorktree: async (_c, a) => {
      replays.push(a.replay)
      throw a.replay ? new OrcaRpcError('worktree.create', 'retry_not_replayable', 'none') : lost('worktree.create')
    },
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [wt('/p/krill', { branch: 'feat' }), ...(replays.length ? [wt('/p/w/fix-login')] : [])],
    }),
  })
  expect((await failure(t.start(fresh))).status).toBe(504)
  expect(t.saved.all()).toHaveLength(1)
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(404)
  expect(f.message).toContain('--worktree "r1::/p/w/fix-login"')
  expect(replays).toEqual([false, true])
  expect([t.chats, t.saved.all()]).toEqual([[], []])
})

test('does not delete the record when a repeated call cannot connect', async () => {
  let n = 0
  const t = await setup([mac()], {
    createWorktree: async () => {
      throw n++ ? new Error('ws://secret-address') : lost('worktree.create')
    },
  })
  await failure(t.start(fresh))
  const f = await failure(t.start(fresh))
  expect(f.status).toBe(502)
  expect(f.message).not.toContain('secret')
  expect(t.saved.all()).toHaveLength(1)
})

test('when the result of the first text is unknown, sends the same text and ID even after a server restart and a branch change', async () => {
  const worktrees = [wt('/p/krill', { branch: 'feat' })]
  const t = await setup([mac({ worktrees })])
  const send = t.deps.sendToAgent
  let first = true
  t.deps.sendToAgent = async (c, a) => {
    const r = await send(c, a)
    if (!first) return r
    first = false
    throw lost('agent.send')
  }
  const f = await failure(t.start())
  expect(f.status).toBe(504)
  worktrees[0] = wt('/p/krill', { branch: 'other' })
  const again = t.build()
  expect((await again.tasks.start(q, t.lookup.local())).task.state).toBe('working')
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]).toEqual(t.sent[0])
  expect(t.chats).toHaveLength(1)
})

test('calling a request that already started only tells the current state, and refuses different content', async () => {
  const t = await setup()
  const [a, b] = await Promise.all([t.start(), t.start()])
  expect(b).toEqual(a)
  expect(t.sent).toHaveLength(1)
  expect(await failure(t.start({ ...q, title: 'Another title' }))).toEqual({
    status: 400,
    message: 'Same request ID, but the content differs from the first time.',
  })
})

test('keeps only the last 200 finished tasks', async () => {
  const t = await setup()
  await t.start()
  const one = t.saved.get(TASK)!
  for (let i = 0; i < 205; i++) t.saved.save({ ...one, id: `tk_${i}`, state: 'done', updatedAt: i })
  const left = t.build().saved.all()
  expect(left).toHaveLength(201)
  expect(left.some((x) => x.id === TASK)).toBe(true)
  expect(left.some((x) => x.id === 'tk_4')).toBe(false)
})

test('the logs hold neither the title nor the body', async () => {
  const t = await setup([mac()], {
    sendToAgent: async () => {
      throw new OrcaRpcError('agent.send', 'x', 'not allowed')
    },
  })
  expect((await failure(t.start())).status).toBe(502)
  expect(t.logs.length).toBeGreaterThan(0)
  expect(t.logs.join('\n')).not.toContain('secret')
})

test('passes the effort to the chat and checks that it started with that value', async () => {
  const e = efforts()
  const t = await withEffort(e)
  const r = await t.start({ ...q, model: 'm1', effort: 'high' })
  expect(r.task).toMatchObject({ state: 'working', effort: 'high' })
  expect(t.chats).toMatchObject([{ model: 'm1', effort: 'high' }])
  expect(e.closed).toEqual([])
})

test('refuses an effort that is not in the list before creating anything', async () => {
  const t = await withEffort(efforts())
  expect(await failure(t.start({ ...fresh, model: 'm1', effort: 'ultra' }))).toEqual({
    status: 400,
    message: 'mac: m1 does not accept effort ultra. Available: low, high',
  })
  expect([t.made, t.chats, t.saved.all()]).toEqual([[], [], []])
})

test('when the list comes back empty, checks after creating the chat, and otherwise closes it without sending the text', async () => {
  const e = efforts({ catalog: false })
  const t = await withEffort(e)
  expect(await failure(t.start({ ...q, model: 'm1', effort: 'ultra' }))).toMatchObject({
    status: 400,
    message: 'mac: m1 does not accept effort ultra. Available: low, high',
  })
  expect(e.closed).toEqual([`krill-${ID}`])
  expect([t.sent, t.saved.all()]).toEqual([[], []])
})

test('notices even when orca silently drops the effort', async () => {
  const e = efforts({ catalog: false, ignore: true })
  const t = await withEffort(e)
  expect((await failure(t.start({ ...q, model: 'm1', effort: 'high' }))).status).toBe(400)
  expect(e.closed).toEqual([`krill-${ID}`])
  expect(t.sent).toEqual([])
})

test('a request without an effort counts as the same request as before', async () => {
  const t = await setup()
  await t.start()
  expect((await t.start()).task.state).toBe('working')
  expect(t.saved.get(TASK)!.body).toBe(q.body)
})
