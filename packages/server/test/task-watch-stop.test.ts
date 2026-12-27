import { type WaitResult } from '../src/orca/client.js'
import { expect, test } from 'vitest'
import { done, saved, setup } from './task-watch-fixture.js'

/** When a stop is sent, the chat that took the work becomes what after says. */
const halting = (t: ReturnType<typeof setup>, after: () => void = () => t.set({ status: 'idle' })) => {
  const cancels: number[] = []
  const halt = (ms = 3000) =>
    t.watch().halt(
      'tk_1',
      async () => {
        cancels.push(t.w.now)
        after()
      },
      ms,
    )
  return { cancels, halt }
}
const cancelled: WaitResult = { status: 'done', outcome: 'cancellation', shared: false }
const running: WaitResult = { status: 'timed_out', stage: 'turn_running' }

test('stop: marks it stopped once the stop is sent and it is seen idle, and makes no news of failure', async () => {
  const t = setup()
  t.w.turn = cancelled
  const h = halting(t)
  expect(await h.halt()).toEqual({ outcome: 'halted', queued: false })
  expect(h.cancels).toHaveLength(1)
  expect(t.get()).toMatchObject({ state: 'halted', news: null })
  await t.sweep(2)
  expect(t.sent).toEqual([])
  expect(t.view().now).toBe('ok')
})

test('stop: a chat that stopped at once and left the list also counts as stopped when it is open nowhere', async () => {
  const t = setup()
  t.w.turn = { status: 'unproven', reason: 'unattributed' }
  const h = halting(t, () => void (t.w.open.mini = []))
  expect(await h.halt()).toEqual({ outcome: 'halted', queued: false })
  expect(t.get().state).toBe('halted')
  await t.gone()
  expect(t.sent).toEqual([])
})

test('stop: even if the state remains, it is stopped when the turn of the last text has ended', async () => {
  const t = setup()
  t.w.turn = running
  const h = halting(t, () => {
    t.set({ status: 'attention' })
    t.w.turn = cancelled
  })
  expect((await h.halt()).outcome).toBe('halted')
})

test('stop: tells about texts left waiting', async () => {
  const t = setup()
  t.w.turn = { status: 'timed_out', stage: 'queued' }
  expect(await halting(t).halt()).toEqual({ outcome: 'halted', queued: true })
})

test('stop: stays as is when it cannot be confirmed, and decides as usual after that', async () => {
  const t = setup()
  t.w.turn = running
  const h = halting(t, () => undefined)
  expect(await h.halt(0)).toEqual({ outcome: 'unconfirmed', queued: false })
  expect(t.get().state).toBe('working')
  t.w.turn = done
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(t.get().state).toBe('done')
})

test('stop: sends no stop to an idle chat, and does not overwrite a result that just came in', async () => {
  const t = setup()
  t.finish('pitter: 끝냄')
  const h = halting(t)
  expect(await h.halt()).toEqual({ outcome: 'settled', queued: false })
  expect(h.cancels).toEqual([])
  expect(t.get().state).toBe('done')

  const u = setup()
  u.finish('no mark yet')
  const k = halting(u)
  expect(await k.halt()).toEqual({ outcome: 'idle', queued: false })
  expect([k.cancels, u.get().state]).toEqual([[], 'halted'])
})

test('stop: sends no stop when the device cannot be asked', async () => {
  const t = setup()
  t.w.hosts[1]!.state = 'disconnected'
  const h = halting(t)
  await expect(h.halt()).rejects.toMatchObject({ status: 502 })
  expect(h.cancels).toEqual([])
})

test('stop: a waiting command receives the stop, and undelivered news counts as received', async () => {
  const t = setup([
    saved({ news: { requestId: 'n', state: 'question', text: 'x', answer: null, cut: false, how: 'held' } }),
  ])
  t.w.turn = cancelled
  const waiting = t.watch().wait('tk_1', 5000)
  await halting(t).halt()
  expect(await waiting).toMatchObject({ timedOut: false, task: { state: 'halted' } })
  expect(t.get().news!.how).toBe('taken')
})

test('the watcher does not decide the turn as failed while it is being stopped', async () => {
  const t = setup()
  t.w.turn = cancelled
  let swept: Promise<void> | undefined
  const h = halting(t, () => {
    t.set({ status: 'idle' })
    swept = t.sweep()
  })
  expect((await h.halt()).outcome).toBe('halted')
  await swept
  expect(t.get()).toMatchObject({ state: 'halted', news: null })
})
