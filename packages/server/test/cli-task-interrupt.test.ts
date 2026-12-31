import type { CliTaskSend } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { type SavedTask } from '../src/storage/records.js'
import { requireCleanStop } from '../src/tasks/task-halt.js'
import { agent, at as folder, failure } from './cli-fixture.js'
import { ID, lost, mac, me, q, setup, TASK, uuid } from './cli-tasks-fixture.js'
import { served } from './task-server-fixture.js'

const urgent: CliTaskSend = { requestId: uuid(20), body: 'Change course', from: q.from, interrupt: true }

/** One handed-out task. order records stops and texts as they reach the chat. */
async function working(over: Partial<SavedTask> = {}) {
  const t = await setup([mac({ agents: [me, agent({ sessionId: `krill-${ID}` })] })])
  await t.start()
  t.saved.update(TASK, over)
  const order: string[] = []
  const submit = t.sessions.submitAutomation
  t.sessions.stop = ({ sessionId }) => void order.push(`stop ${sessionId}`)
  t.sessions.submitAutomation = async (a) => {
    order.push(`text ${a.sessionId}`)
    return submit(a)
  }
  return { ...t, order, send: (x = urgent) => t.tasks.send(TASK, x, t.lookup.local()) }
}
const STOP = `stop krill-${ID}`
const TEXT = `text krill-${ID}`

test('stops the running turn and then sends the text', async () => {
  const t = await working()
  expect(await t.send()).toMatchObject({ interrupt: 'halted', task: { state: 'working' } })
  expect(t.order).toEqual([STOP, TEXT])
  expect(t.saved.get(TASK)!.round).toMatchObject({ requestId: urgent.requestId, sent: true })
})

test('without interrupt, a running turn is left alone', async () => {
  const t = await working()
  const { interrupt: _, ...plain } = urgent
  expect((await t.send(plain)).interrupt).toBeUndefined()
  expect(t.order).toEqual([TEXT])
})

test('sends nothing when the stop is not confirmed, and the same request can be tried again', async () => {
  const t = await working()
  const before = t.saved.get(TASK)!
  t.halts.confirm = false
  const e = await failure(t.send())
  expect(e.status).toBe(409)
  expect(e.message).toContain('could not be confirmed')
  expect(t.order).toEqual([STOP])
  expect(t.saved.get(TASK)).toEqual(before)
  t.halts.confirm = true
  expect(await t.send()).toMatchObject({ interrupt: 'halted' })
  expect(t.order).toEqual([STOP, STOP, TEXT])
})

test('sends nothing when an earlier text is still queued', async () => {
  const t = await working()
  t.halts.queued = true
  expect(await failure(t.send())).toMatchObject({ status: 409 })
  expect(t.order).toEqual([STOP])
  expect(t.saved.get(TASK)!.state).toBe('halted')
})

test('sends nothing when the stop cannot be delivered', async () => {
  const t = await working()
  t.sessions.stop = () => {
    throw new Error('not allowed')
  }
  expect((await failure(t.send())).status).toBe(502)
  expect(t.order).toEqual([])
  expect(t.saved.get(TASK)!.state).toBe('working')
})

test.each(['question', 'done', 'halted'] as const)('sends to work in state %s without a stop', async (state) => {
  const t = await working({ state })
  const r = await t.send()
  expect(r.interrupt).toBeUndefined()
  expect(r.task.state).toBe('working')
  expect(t.order).toEqual([TEXT])
})

test('a repeated request never stops the turn that its own text started', async () => {
  const t = await working()
  await t.send()
  await t.send()
  expect(t.order).toEqual([STOP, TEXT])

  const u = await working()
  const submit = u.sessions.submitAutomation
  u.sessions.submitAutomation = async (a) => {
    await submit(a)
    throw lost('agent.send')
  }
  expect((await failure(u.send())).status).toBe(504)
  u.sessions.submitAutomation = submit
  await u.send()
  expect(u.order).toEqual([STOP, TEXT, TEXT])
  expect(u.sent.at(-1)).toEqual(u.sent.at(-2))
})

test('a send that would be refused does not stop the turn', async () => {
  const t = await working()
  expect((await failure(t.send({ ...urgent, from: { ...q.from, me: 'other' } }))).status).toBe(403)
  t.sessions.list = () => [me]
  expect((await failure(t.send())).status).toBe(404)
  expect(t.order).toEqual([])
})

test('says why nothing was sent for each result of a stop', () => {
  const check = (outcome: 'halted' | 'settled' | 'idle' | 'unconfirmed', queued = false) =>
    requireCleanStop(TASK, { outcome, queued })
  expect(() => check('halted')).not.toThrow()
  expect(() => check('halted', true)).toThrow('still queued')
  expect(() => check('settled')).toThrow('ended before the stop')
  expect(() => check('idle')).toThrow('no turn to stop')
  expect(() => check('unconfirmed')).toThrow('could not be confirmed')
})

test('route: accepts interrupt and refuses other values', async () => {
  // An agent that works until it is stopped.
  const t = await served(ID, (turn) => new Promise((r) => turn.signal.addEventListener('abort', () => r())))
  const from = { here: folder(t.project) }
  await t.ask('POST', '/tasks', { ...q, worktreeId: t.worktreeId, from })
  await expect.poll(() => t.sent.length).toBe(1)
  const path = `/tasks/${TASK}/messages`
  expect((await t.ask('POST', path, { ...urgent, from, interrupt: 'yes' })).status).toBe(400)
  const r = await t.ask('POST', path, { ...urgent, from })
  expect(r).toMatchObject({ status: 200, body: { interrupt: 'halted', task: { state: 'working' } } })
}, 20_000)
