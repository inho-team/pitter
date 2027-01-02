import { expect, test } from 'vitest'
import { AiSlots } from '../src/agents/ai-slots.js'

function fixture(limit = 1) {
  let now = 0
  const pool = new AiSlots(() => now)
  pool.configure(limit)
  const start = (id: string, direct = true, coordinator = false) => {
    const controller = new AbortController()
    return pool.enter({ id, sessionId: id, worktreeId: 'project', direct, coordinator }, controller.signal, () =>
      controller.abort(),
    )
  }
  const queue = () => pool.snapshot().queue.map((row) => row.id)
  return {
    pool,
    start,
    queue,
    tick: () => {
      now += 90_000
    },
  }
}

test('explicit urgent FIFO survives cancellation and a safety stop, without preemption', async () => {
  const { pool, start, queue } = fixture()
  const a = start('A')
  const normal = start('B')
  const bot = start('urgent', false)
  const c = start('C')
  const d = start('D')
  const e = start('E')
  expect(pool.urgent('urgent')).toBe(false)
  for (const id of ['C', 'D', 'E']) expect(pool.urgent(id)).toBe(true)
  expect(queue()).toEqual(['C', 'D', 'E', 'B', 'urgent'])
  const canceled = expect(d.ready).rejects.toThrow()
  expect(pool.cancel('D')).toBe(true)
  await canceled
  pool.configure(0)
  expect(pool.snapshot().running.map((row) => row.id)).toEqual(['A'])
  a.finish()
  expect(queue()).toEqual(['C', 'E', 'B', 'urgent'])
  pool.configure(1)
  await c.ready
  a.finish()
  expect(queue()).toEqual(['E', 'B', 'urgent'])
  c.finish()
  await e.ready
  e.finish()
  await normal.ready
  normal.finish()
  await bot.ready
  bot.finish()
})

test('shares one reacquisition across waits and ignores duplicate completion', async () => {
  const { pool, start, queue } = fixture()
  const parent = start('parent')
  const worker = start('worker', false)
  const result = Promise.withResolvers<number>()
  const resumed = parent.wait('worker', result.promise)
  await worker.ready
  result.resolve(1)
  result.resolve(2)
  await Promise.resolve()
  expect(queue()).toEqual(['parent'])
  worker.finish()
  await expect(resumed).resolves.toBe(1)
  expect(pool.snapshot().running).toHaveLength(1)
  parent.finish()
})

test('lends the last slot once, ages automation and keeps hosts independent', () => {
  const { start, queue, tick } = fixture()
  start('running')
  start('bot', false)
  start('direct')
  start('lead', false, true)
  expect(queue()).toEqual(['lead', 'direct', 'bot'])
  tick()
  expect(queue()).toEqual(['bot', 'direct', 'lead'])
  const other = fixture()
  other.start('running')
  expect(other.queue()).toEqual([])
})

test('keeps parallel tools charged and releases an idle wait for each supported source', async () => {
  for (const reason of ['ci', 'build', 'device', 'approval', 'answer', 'worker'] as const) {
    const { start, pool } = fixture()
    const turn = start('turn')
    await turn.wait(reason, Promise.resolve(), () => true)
    expect(pool.snapshot().running).toHaveLength(1)
    const result = Promise.withResolvers<void>()
    const waiting = turn.wait(reason, result.promise)
    expect(pool.snapshot().waiting[0]?.reason).toBe(reason)
    expect(pool.snapshot().running).toHaveLength(0)
    result.resolve()
    await waiting
    expect(pool.snapshot().running).toHaveLength(1)
    turn.finish()
  }
})

test('reduces automatic capacity without interrupting active requests and delays recovery', async () => {
  const { pool, tick, start, queue } = fixture()
  pool.configure('auto')
  pool.sample('idle')
  tick()
  pool.sample('idle')
  const active = Array.from({ length: 8 }, (_, i) => start(String(i)))
  for (const [level, limit] of [
    ['normal', 6],
    ['busy', 3],
    ['critical', 0],
  ] as const) {
    pool.sample(level)
    expect(pool.snapshot().limit).toBe(limit)
    expect(pool.snapshot().running).toHaveLength(8)
  }
  const queued = start('urgent')
  pool.urgent('urgent')
  for (const turn of active) turn.finish()
  pool.sample('normal')
  expect(queue()).toEqual(['urgent'])
  tick()
  pool.sample('normal')
  await queued.ready
  expect(queue()).toEqual([])
})

test('external hooks never consume a second seat', () => {
  const { pool, start } = fixture()
  const controller = new AbortController()
  const external = pool.enter(
    { id: 'x', sessionId: 's', worktreeId: 'w', direct: true, coordinator: false },
    controller.signal,
    () => controller.abort(),
    true,
  )
  start('local')
  expect(pool.snapshot().running.map((r) => r.id)).toEqual(['local'])
  expect(pool.snapshot().external.map((r) => r.id)).toEqual(['x'])
  external.finish()
  expect(pool.snapshot().running).toHaveLength(1)
})

test('admits only one coordinator and gives a 90-second head precedence over the next lead', () => {
  const { start, queue, tick } = fixture(2)
  const lead = start('lead', true, true)
  start('current')
  start('worker')
  start('second lead', true, true)
  expect(queue()).toEqual(['worker', 'second lead'])
  tick()
  lead.finish()
  expect(queue()).toEqual(['second lead'])
})
