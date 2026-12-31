import { served } from './task-server-fixture.js'
import type { CliTaskSend, RemoteStatus } from '@pitter/protocol'
import { expect, test, vi, onTestFinished } from 'vitest'
import { TaskWatch } from '../src/tasks/task-watch.js'
import { type SavedTask } from '../src/storage/records.js'
import { firstText, nextText } from '../src/tasks/task-text.js'
import { agent, at as folder, failure, from as remote, type Fake } from './cli-fixture.js'
import { uuid, ID, TASK, me, mac, q, sender, lost, setup, efforts, withEffort } from './cli-tasks-fixture.js'

const more: CliTaskSend = { requestId: uuid(20), body: 'This too', from: q.from }
/** There is one handed-out task and its chat is open. */
async function working(over: Partial<SavedTask> = {}, list?: Fake[]) {
  const kid = agent({ sessionId: `krill-${ID}`, status: 'idle' })
  const t = await setup(list ?? [mac({ agents: [me, agent({ sessionId: 'other' }), kid] })])
  await t.start()
  t.saved.update(TASK, over)
  const by = t.lookup.local()
  return { ...t, by, kid, send: (x = more, c = by) => t.tasks.send(TASK, x, c) }
}
const NOT_MINE = { status: 403, message: 'Only the chat that handed out this work can use it.' }

test('shows only the unfinished work of the chat that handed it out, and everything with all', async () => {
  const t = await working()
  await t.start({ ...q, requestId: uuid(2), from: { ...q.from, me: 'other' } })
  await t.start({ ...q, requestId: uuid(3) })
  t.saved.update(`tk_${uuid(3)}`, { state: 'done' })
  const ids = async (x: { all: boolean; me?: string }) => (await t.tasks.list(x, t.by)).map((r) => r.id)
  expect(await ids({ all: false, me: 'me' })).toEqual([TASK])
  expect((await ids({ all: true, me: 'me' })).sort()).toEqual([TASK, `tk_${uuid(2)}`, `tk_${uuid(3)}`])
  expect((await ids({ all: false })).sort()).toEqual([TASK, `tk_${uuid(2)}`])
  expect(await t.tasks.list({ all: false }, remote('elsewhere'))).toEqual([])
})

test('a chat after /clear still counts as the one that handed the work out', async () => {
  const t = await working({}, [
    mac({ agents: [me, agent({ sessionId: `krill-${ID}` })], root: async (id) => (id === 'now' ? 'me' : id) }),
  ])
  expect(await t.tasks.list({ all: false, me: 'now' }, t.by)).toHaveLength(1)
  await t.tasks.drop(TASK, { me: 'now' }, t.by)
  expect(t.saved.get(TASK)!.state).toBe('dropped')
})

test('other chats and other devices cannot use it, and without its own ID only the same device is checked', async () => {
  const t = await working()
  const other = { ...more, from: { ...q.from, me: 'other' } }
  expect(await failure(t.send(other))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.wait(TASK, { me: 'other', timeoutMs: 10 }, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.drop(TASK, { me: 'other' }, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.drop(TASK, {}, remote('elsewhere', true)))).toEqual(NOT_MINE)
  expect(await t.tasks.wait(TASK, { timeoutMs: 10 }, t.by)).toMatchObject({ timedOut: true })
  expect(await failure(t.tasks.drop('tk_x', {}, t.by))).toMatchObject({ status: 404 })
})

test('sending to finished work makes it active again, and news not yet delivered counts as received', async () => {
  const news = { requestId: 'n', state: 'done' as const, text: 't', answer: 'a', cut: false, how: 'held' as const }
  const t = await working({ state: 'done', told: 'k', news })
  expect((await t.send()).task).toMatchObject({ state: 'working', news: { held: false } })
  expect(t.sent.at(-1)).toEqual({
    host: 0,
    id: `krill-${ID}`,
    text: nextText({ sender, id: TASK, title: q.title, body: more.body }),
    requestId: more.requestId,
  })
  expect(t.saved.get(TASK)).toMatchObject({ told: 'k', round: { requestId: more.requestId, sent: true } })
  expect(t.saved.get(TASK)!.round.judged).toBeUndefined()
})

test('leaves everything as is when sending fails, and does not send to a closed chat', async () => {
  const t = await working({ state: 'question' })
  const before = t.saved.get(TASK)!
  t.sessions.submitAutomation = async () => {
    throw new Error('not allowed')
  }
  expect((await failure(t.send())).status).toBe(502)
  expect(t.saved.get(TASK)).toMatchObject({ state: 'question', round: before.round })
  const u = await working({ state: 'question' }, [mac()])
  u.sessions.list = () => [me]
  expect(await failure(u.send())).toEqual({
    status: 404,
    message: `The chat that took the work is closed. Reopen it, or hand it out again to a new chat with pitter task retry ${TASK}.`,
  })
  expect(u.sent).toHaveLength(1)
})

test('when the result of sending is unknown, sends the same text again with the same request ID, and refuses a different body', async () => {
  const t = await working({ state: 'question' })
  const send = t.sessions.submitAutomation
  t.sessions.submitAutomation = async (a) => {
    await send(a)
    throw lost('agent.send')
  }
  expect((await failure(t.send())).status).toBe(504)
  expect(t.saved.get(TASK)!.state).toBe('working')
  t.sessions.submitAutomation = send
  expect((await failure(t.send({ ...more, body: 'Another text' }))).status).toBe(400)
  await t.send()
  await t.send()
  expect(t.sent).toHaveLength(3)
  expect(t.sent[2]).toEqual(t.sent[1])
})

test('reopening finished work also checks the limit of four', async () => {
  const t = await working({ state: 'done' })
  for (let n = 2; n < 6; n++) await t.start({ ...q, requestId: uuid(n) })
  expect((await failure(t.send())).status).toBe(403)
  expect(t.saved.get(TASK)!.state).toBe('done')
})

test('a device without permission cannot follow up on work on another device', async () => {
  const t = await working()
  t.saved.update(TASK, { owner: { hostId: 'far', sessionId: null, chat: false } })
  expect((await failure(t.send(more, remote('far')))).message).toContain('only on the device itself')
  await t.send(more, remote('far', true))
})

test('giving up waiting does not touch the agent or the worktree', async () => {
  const t = await working()
  const before = [t.made.length, t.chats.length, t.sent.length]
  expect((await t.tasks.drop(TASK, { me: 'me' }, t.by)).state).toBe('dropped')
  expect([t.made.length, t.chats.length, t.sent.length]).toEqual(before)
})

test('routes: response shapes, input checks, missing work and the external port', async () => {
  const t = await served(ID)
  const from = { here: folder(t.project) }
  const one = { ...q, worktreeId: t.worktreeId, from }
  expect(await t.ask('POST', '/tasks', one)).toMatchObject({
    status: 200,
    body: { started: { task: { id: TASK, state: 'working' }, tell: 'wait' } },
  })
  expect(await t.ask('GET', `/tasks/${TASK}`)).toMatchObject({ status: 200, body: { task: { id: TASK } } })
  expect(await t.ask('GET', '/tasks?all=1')).toMatchObject({ status: 200, body: { tasks: [{ id: TASK }] } })
  expect(await t.ask('POST', `/tasks/${TASK}/wait`, { timeoutMs: 5 })).toMatchObject({
    status: 200,
    body: { timedOut: true, task: { id: TASK } },
  })
  expect(await t.ask('POST', `/tasks/${TASK}/messages`, { ...more, from })).toMatchObject({
    status: 200,
    body: { task: { state: 'working' } },
  })
  expect(await t.ask('POST', `/tasks/${TASK}/drop`, {})).toMatchObject({ body: { task: { state: 'dropped' } } })
  for (const [path, body] of [
    ['/tasks', { ...one, title: '' }],
    [`/tasks/${TASK}/wait`, { timeoutMs: 0 }],
    [`/tasks/${TASK}/wait`, { timeoutMs: 50_001 }],
    [`/tasks/${TASK}/messages`, { ...more, body: ' ' }],
    [`/tasks/${TASK}/drop`, { all: true }],
  ] as const)
    expect((await t.ask('POST', path, body)).status, path).toBe(400)
  expect(await t.ask('GET', '/tasks/tk_x')).toMatchObject({ status: 404, body: { code: 'not_found' } })
  const { port } = (await t.api('PATCH', '/remote', { enabled: true })) as RemoteStatus
  expect((await t.ask('GET', '/tasks', undefined, { base: `http://127.0.0.1:${port}` })).status).not.toBe(200)
})

test('news arrives in the chat when the waiting connection is cut', async () => {
  const t = await served(ID)
  const r = await t.ask('POST', '/tasks', {
    ...q,
    worktreeId: t.worktreeId,
    from: { me: 'me', here: folder(t.project) },
  })
  expect(r.status).toBe(200)
  const tell = (r.body.started as { tell: string }).tell
  const gone = new AbortController()
  const watch = vi.spyOn(TaskWatch.prototype, 'wait')
  onTestFinished(() => watch.mockRestore())
  const waiting = t.ask('POST', `/tasks/${TASK}/wait`, { me: 'me', timeoutMs: 20_000 }, { signal: gone.signal })
  await vi.waitFor(() => expect(watch).toHaveBeenCalledOnce())
  gone.abort()
  await expect(waiting).rejects.toThrow()
  await vi.waitFor(() => expect(watch.mock.calls[0]?.[2]?.aborted).toBe(true))
  t.finish('pitter: 끝냄')
  expect(tell).toBe('chat')
  await expect.poll(() => t.sent.filter((s) => s.id === 'me').length, { timeout: 9000 }).toBe(1)
}, 15_000)

async function stoppable(over: Partial<SavedTask> = {}, list?: Fake[]) {
  const stops: string[] = []
  const closed: string[] = []
  const t = await working(over, list)
  t.sessions.stop = ({ sessionId }) => void stops.push(sessionId)
  t.sessions.close = ({ sessionId }) => void closed.push(sessionId)
  return { ...t, stops, closed, stop: (c = t.by) => t.tasks.stop(TASK, { me: 'me' }, c) }
}

test('a stop targets the managed chat and marks the task stopped', async () => {
  const t = await stoppable()
  const r = await t.stop()
  expect(r).toMatchObject({ outcome: 'halted', queued: false, task: { state: 'halted' } })
  expect(t.stops).toEqual([`krill-${ID}`])
  // Stopped work leaves the limit of four.
  for (const n of [2, 3, 4, 5]) await t.start({ ...q, requestId: uuid(n) })
})

test('does not change the state when the stop cannot be confirmed', async () => {
  const t = await stoppable()
  t.halts.confirm = false
  expect(await t.stop()).toMatchObject({ outcome: 'unconfirmed', task: { state: 'working' } })
})

test('tells about texts left waiting', async () => {
  const t = await stoppable()
  t.halts.queued = true
  expect((await t.stop()).queued).toBe(true)
})

test('work that never started cannot be stopped, and work that is not running is left as is', async () => {
  const t = await stoppable({ state: 'starting' })
  expect((await failure(t.stop())).message).toContain(`--retry ${ID}`)
  const u = await stoppable({ state: 'question' })
  expect(await u.stop()).toMatchObject({ outcome: 'idle', task: { state: 'question' } })
  expect([t.stops, u.stops]).toEqual([[], []])
})

test('leaves everything as is when the stop cannot be sent', async () => {
  const t = await stoppable()
  t.sessions.stop = () => {
    throw new Error('not allowed')
  }
  expect((await failure(t.stop())).status).toBe(502)
  expect(t.saved.get(TASK)!.state).toBe('working')
})

test('only the chat that handed out the work can stop, close or hand it out again, and a device without permission cannot do so for work on another device', async () => {
  const t = await stoppable()
  const other = { me: 'other' }
  expect(await failure(t.tasks.stop(TASK, other, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.close(TASK, other, t.by))).toEqual(NOT_MINE)
  expect(await failure(t.tasks.retry(TASK, { requestId: uuid(2), from: { ...q.from, me: 'other' } }, t.by))).toEqual(
    NOT_MINE,
  )
  t.saved.update(TASK, { owner: { hostId: 'far', sessionId: null, chat: false } })
  expect((await failure(t.stop(remote('far')))).message).toContain('only on the device itself')
  expect((await failure(t.tasks.close(TASK, {}, remote('far')))).message).toContain('only on the device itself')
  expect((await t.stop(remote('far', true))).outcome).toBe('halted')
})

test('keeps sending to stopped work even when its chat is not in the list', async () => {
  const t = await stoppable({}, [mac()])
  await t.stop()
  expect((await t.send()).task.state).toBe('working')
  expect(t.sent).toHaveLength(2)
})

test('closes the chat of finished work, and only once when called again', async () => {
  const t = await stoppable({ state: 'done' })
  expect(await t.tasks.close(TASK, { me: 'me' }, t.by)).toMatchObject({ state: 'done', chatClosed: true })
  expect((await t.tasks.close(TASK, { me: 'me' }, t.by)).chatClosed).toBe(true)
  expect(t.closed).toEqual([`krill-${ID}`])
  expect([t.made.length, t.saved.get(TASK)!.worktreeId]).toEqual([0, 'r1::/p/krill'])
})

test('does not close while it is working, and records nothing when closing fails', async () => {
  const t = await stoppable()
  expect((await failure(t.tasks.close(TASK, { me: 'me' }, t.by))).message).toBe(
    `It is still working. Stop it first with pitter task stop ${TASK}.`,
  )
  t.saved.update(TASK, { state: 'failed' })
  t.sessions.close = () => {
    throw new Error('not allowed')
  }
  expect((await failure(t.tasks.close(TASK, { me: 'me' }, t.by))).status).toBe(502)
  expect(t.saved.get(TASK)!.chatClosed).toBeUndefined()
})

test('does not send to a closed chat even for stopped work, and tells how to hand it out again', async () => {
  const t = await stoppable({}, [mac()])
  await t.stop()
  t.sessions.list = () => [me]
  await t.tasks.close(TASK, { me: 'me' }, t.by)
  expect((await failure(t.send())).message).toContain(`pitter task retry ${TASK}`)
})

const NEXT = `tk_${uuid(2)}`
const again = (over: object = {}) => ({ requestId: uuid(2), from: q.from, ...over })

test('handing out again sends the first body to a new chat in the same worktree and ends the earlier task', async () => {
  const t = await stoppable({ state: 'failed', model: 'm1' })
  const r = await t.tasks.retry(TASK, again(), t.by)
  expect(r).toMatchObject({
    tell: 'chat',
    task: { id: NEXT, state: 'working', worktreeId: 'r1::/p/krill', sessionId: `krill-${uuid(2)}`, retryOf: TASK },
  })
  expect(t.chats.at(-1)).toMatchObject({ sessionId: `krill-${uuid(2)}`, agent: 'codex', model: 'm1' })
  expect(t.sent.at(-1)).toEqual({
    host: 0,
    id: `krill-${uuid(2)}`,
    requestId: uuid(2),
    text: firstText({
      sender,
      id: NEXT,
      title: q.title,
      body: q.body,
      again: true,
      profile: { id: 'gpt', version: 1 },
    }),
  })
  expect(t.saved.get(TASK)).toMatchObject({ state: 'retried', retriedBy: NEXT })
  expect(t.closed).toEqual([])
  expect((await failure(t.tasks.retry(TASK, again({ requestId: uuid(3) }), t.by))).message).toBe(
    `This work was already handed out again. New task: ${NEXT}`,
  )
})

test('changing the agent when handing out again does not carry over the model and effort of the earlier task', async () => {
  const e = efforts()
  const t = await withEffort(e)
  await t.start({ ...q, model: 'm1', effort: 'high' })
  t.saved.update(TASK, { state: 'not_done' })
  t.sessions.available = async () => ['codex', 'claude']
  await t.tasks.retry(TASK, again({ agent: 'claude', body: 'New body' }), t.lookup.local())
  const made = t.chats.at(-1)!
  expect(made).toMatchObject({ agent: 'claude' })
  expect([made.model, (made as { effort?: string }).effort]).toEqual([undefined, undefined])
  expect(t.sent.at(-1)!.text).toContain('New body')
  expect(t.saved.get(NEXT)).toMatchObject({ body: 'New body' })
})

test('does not hand out again work that is running, or old work whose body is not stored', async () => {
  const t = await stoppable()
  expect((await failure(t.tasks.retry(TASK, again(), t.by))).message).toBe(
    `It is still working. Stop it first with pitter task stop ${TASK}.`,
  )
  const { body: _body, ...old } = t.saved.get(TASK)!
  t.saved.save({ ...old, state: 'failed' })
  expect((await failure(t.tasks.retry(TASK, again(), t.by))).message).toBe(
    'The body first handed out is no longer stored. Give a body with --body-file.',
  )
  expect(t.saved.all()).toHaveLength(1)
  await t.tasks.retry(TASK, again({ body: 'again' }), t.by)
})

test('when handing out again fails to create the chat, leaves the earlier task as is and continues with the same request', async () => {
  const t = await stoppable({ state: 'failed' })
  const create = t.sessions.ensureAutomation
  t.sessions.ensureAutomation = async () => {
    throw lost('agentSession.create')
  }
  expect((await failure(t.tasks.retry(TASK, again(), t.by))).status).toBe(504)
  expect(t.saved.get(TASK)!.state).toBe('failed')
  expect(t.saved.get(NEXT)!.state).toBe('starting')
  t.sessions.ensureAutomation = create
  expect((await failure(t.tasks.retry(TASK, again({ body: 'Another text' }), t.by))).message).toBe(
    'Same request ID, but the content differs from the first time.',
  )
  expect((await t.tasks.retry(TASK, again(), t.by)).task.state).toBe('working')
  expect(t.saved.get(TASK)!.state).toBe('retried')
})

test('handing out again does not count the earlier task toward the limit of four', async () => {
  const t = await stoppable({ state: 'failed' })
  for (const n of [5, 6, 7]) await t.start({ ...q, requestId: uuid(n) })
  expect((await failure(t.start({ ...q, requestId: uuid(8) }))).status).toBe(403)
  expect((await t.tasks.retry(TASK, again(), t.by)).task.state).toBe('waiting')
})

test('routes: stop, close and hand out again', async () => {
  const t = await served(ID)
  const from = { here: folder(t.project) }
  await t.ask('POST', '/tasks', { ...q, worktreeId: t.worktreeId, from })
  expect(await t.ask('POST', `/tasks/${TASK}/close`, {})).toMatchObject({ status: 400 })
  t.finish('No verdict')
  await expect
    .poll(async () => (await t.ask('GET', '/sessions/krill-' + ID)).body)
    .toMatchObject({ sessions: [{ status: 'idle' }] })
  expect(await t.ask('POST', `/tasks/${TASK}/stop`, {})).toMatchObject({
    status: 200,
    body: { outcome: 'idle', queued: false, task: { state: 'halted' } },
  })
  expect(await t.ask('POST', `/tasks/${TASK}/close`, {})).toMatchObject({
    status: 200,
    body: { task: { state: 'halted', chatClosed: true } },
  })
  expect(await t.ask('POST', `/tasks/${TASK}/retry`, { requestId: uuid(2), from })).toMatchObject({
    status: 200,
    body: { started: { task: { id: NEXT, retryOf: TASK, state: 'working' } } },
  })
  expect(await t.ask('GET', `/tasks/${TASK}`)).toMatchObject({ body: { task: { state: 'retried', retriedBy: NEXT } } })
  for (const [path, body] of [
    [`/tasks/${TASK}/stop`, { all: true }],
    [`/tasks/${TASK}/close`, { all: true }],
    [`/tasks/${TASK}/retry`, { requestId: 'x', from }],
    [`/tasks/${TASK}/retry`, { requestId: uuid(3), body: ' ', from }],
  ] as const)
    expect((await t.ask('POST', path, body)).status, path).toBe(400)
  expect((await t.ask('POST', '/tasks/tk_x/stop', {})).status).toBe(404)
})

test('retry models select fresh guidance while retaining the original task profile hash', async () => {
  const t = await setup()
  const first = await t.start({ ...q, model: 'gpt-5.5' })
  expect(t.sent[0]!.text.split('\n')[1]).toContain('profile show gpt')
  expect(first.task.profileHash).toMatch(/^[a-f0-9]{64}$/)
  t.saved.update(TASK, { state: 'failed' })
  const retry = await t.tasks.retry(TASK, again({ model: 'gateway/kimi-k2' }), t.lookup.local())
  expect(t.sent.at(-1)!.text.split('\n')[1]).toContain('profile show kimi')
  expect(retry.task.profileHash).not.toBe(first.task.profileHash)
  expect(t.saved.get(TASK)?.profileHash).toBe(first.task.profileHash)
})
