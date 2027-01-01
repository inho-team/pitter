import { expect, test } from 'vitest'
import type { CliTaskState } from '@pitter/protocol'
import { agent, failure } from './cli-fixture.js'
import { ID, TASK, mac, me, q, setup, uuid } from './cli-tasks-fixture.js'

const BROKEN = 'Three tries in a row failed, so Pitter stopped this task. Only the user can ask for another try.'

/** One handed-out task whose chat is open, left in the given state. */
async function handed(state: CliTaskState = 'failed') {
  const t = await setup([mac({ agents: [me, agent({ sessionId: `krill-${ID}`, status: 'idle' })] })])
  await t.start()
  t.saved.update(TASK, { state })
  return t
}

type Handed = Awaited<ReturnType<typeof handed>>

/** Hands the work out again and leaves the new task in the given state. Returns the new task ID. */
async function after(t: Handed, from: string, n: number, state?: CliTaskState, over: object = {}) {
  const r = await t.tasks.retry(from, { requestId: uuid(n), from: q.from, ...over }, t.lookup.local())
  if (state) t.saved.update(r.task.id, { state })
  return r.task.id
}

const refused = (t: Handed, from: string, n: number, over: object = {}) =>
  t.tasks.retry(from, { requestId: uuid(n), from: q.from, ...over }, t.lookup.local()).then(
    () => undefined,
    (e: unknown) => e,
  )

test('stops the chain when three tries in a row failed, and says only the user can ask for another', async () => {
  const t = await handed()
  const second = await after(t, TASK, 2, 'failed')
  const third = await after(t, second, 3, 'failed')
  expect(t.tasks.show(third)).toMatchObject({ failures: 3, circuitBroken: true })
  expect(await refused(t, third, 4)).toMatchObject({ status: 409, code: 'circuit_broken', message: BROKEN })
  expect(t.saved.get(third)!.state).toBe('failed')
})

test('a result line the worker wrote itself does not count as a failed try', async () => {
  const t = await handed()
  const second = await after(t, TASK, 2, 'not_done')
  const third = await after(t, second, 3, 'failed')
  expect(t.tasks.show(third)).toMatchObject({ failures: 2 })
  expect(t.tasks.show(third).circuitBroken).toBeUndefined()
  expect(t.saved.get(await after(t, third, 4))!.retryOf).toBe(third)
})

test('work the user stopped does not count as a failed try', async () => {
  const t = await handed()
  const second = await after(t, TASK, 2, 'halted')
  const third = await after(t, second, 3, 'dropped')
  const fourth = await after(t, third, 4, 'closed')
  expect(t.tasks.show(fourth)).toMatchObject({ failures: 1 })
  expect(t.saved.get(await after(t, fourth, 5))!.retryOf).toBe(fourth)
})

test('finished work clears the count, so a later failure starts over', async () => {
  const t = await handed()
  const second = await after(t, TASK, 2, 'done')
  const third = await after(t, second, 3, 'failed')
  expect(t.tasks.show(third)).toMatchObject({ failures: 1 })
})

test('reopening keeps the link to the earlier tries and counts from zero', async () => {
  const t = await handed()
  const second = await after(t, TASK, 2, 'failed')
  const third = await after(t, second, 3, 'failed')
  const fourth = await after(t, third, 4, 'failed', { reopen: true })
  expect(t.saved.get(fourth)).toMatchObject({ retryOf: third, reopened: true })
  expect(t.tasks.show(fourth)).toMatchObject({ failures: 1, reopened: true })
  expect(t.tasks.show(fourth).circuitBroken).toBeUndefined()
  expect(t.saved.get(await after(t, fourth, 5))!.retryOf).toBe(fourth)
})

test('work saved before the count existed still loads and counts its last news', async () => {
  const t = await handed()
  const second = await after(t, TASK, 2, 'failed')
  const third = await after(t, second, 3, 'failed')
  for (const id of [TASK, second]) {
    const { outcome, ...old } = t.saved.get(id)!
    expect(outcome).toBe('failed')
    const news = { requestId: uuid(9), state: outcome!, text: 'news', answer: null, cut: false, how: 'taken' as const }
    t.saved.save({ ...old, news })
  }
  expect(t.tasks.show(third)).toMatchObject({ failures: 3, circuitBroken: true })
  expect(await refused(t, third, 4)).toMatchObject({ status: 409, code: 'circuit_broken' })
})

test('the same request ID still answers with the task it handed out, and keeps the link to it', async () => {
  const t = await handed()
  const second = await after(t, TASK, 2, 'failed')
  const third = await after(t, second, 3, 'failed')
  expect(await refused(t, third, 4)).toMatchObject({ status: 409 })
  const replay = await t.tasks.retry(second, { requestId: uuid(3), from: q.from }, t.lookup.local())
  expect(replay.task.id).toBe(third)
  expect(t.saved.get(second)).toMatchObject({ state: 'retried', retriedBy: third, outcome: 'failed' })
  expect(await failure(t.tasks.retry(second, { requestId: uuid(6), from: q.from }, t.lookup.local()))).toEqual({
    status: 400,
    message: `This work was already handed out again. New task: ${third}`,
  })
})
