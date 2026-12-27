import { expect, test } from 'vitest'
import { sleep } from './helpers.js'
import { deltas, NEVER, CLICK, until, setup } from './screen-hub-fixture.js'

test('a screen that joins late first receives the configuration and a keyframe', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3, 4)
  await until(() => a.shown() === 2)
  const b = watch()
  expect(b.kinds).toEqual([2])
  await until(() => launcher.last.count('keyframe') === 1)
  launcher.last.frames(4, 3, 4)
  await until(() => a.shown() === 5)
  expect(b.kinds).toEqual([2, 3, 4])
  expect(a.kinds).toEqual([2, 3, 4, 4, 3, 4])
})

test('keyframe requests are merged but late requests are not lost', async () => {
  const keyframeMs = 300
  const { launcher, watch } = await setup({ keyframeMs })
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  const start = performance.now()
  const late = [watch(), watch(), watch()]
  await until(() => launcher.last.count('keyframe') === 1)
  launcher.last.frames(3)
  await until(() => late.every((v) => v.shown() === 1))
  const later = watch()
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  // Under heavy load the next keyframe may already be requested before the pointer reply.
  await until(() => launcher.last.count('keyframe') >= 2)
  expect(performance.now() - start).toBeGreaterThanOrEqual(keyframeMs - 2)
  expect(launcher.last.count('keyframe')).toBe(2)
  launcher.last.frames(3)
  await until(() => later.shown() === 1)
})

test('the app pauses when even the fastest screen is behind, and resumes once it catches up', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  const holds = () => launcher.last.got.filter((m) => m.type === 'hold').map((m) => m.on)
  launcher.last.frames(2, 3, ...deltas(14))
  await until(() => a.shown() === 15)
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(holds()).toEqual([]) // no pause up to 15 frames. kind 2 is not counted
  launcher.last.frames(4)
  await until(() => holds().length === 1)
  expect(holds()).toEqual([true])
  a.ack(10)
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 2)
  expect(holds()).toEqual([true])
  a.ack(11)
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])
})

test('pauses when behind for long even with few frames, and resumes after nearly draining', async () => {
  const { launcher, watch } = await setup({ holdMs: 100, drainMs: NEVER })
  const a = watch()
  await a.live()
  const app = launcher.last
  const holds = () => app.got.filter((m) => m.type === 'hold').map((m) => m.on)
  /** holds after the previously sent ack has been processed. */
  const settled = async () => {
    const before = app.count('pointer')
    a.input(CLICK)
    await until(() => app.count('pointer') === before + 1)
    return holds()
  }
  // A decoder holding a few frames, or a screen that was still, does not count as behind.
  app.frames(2, 3, ...deltas(3))
  await until(() => a.shown() === 4)
  a.ack(1) // this screen's fastest ack
  await sleep(600)
  app.frames(4, 4)
  await until(() => a.shown() === 6)
  expect(await settled()).toEqual([])
  app.frames(4)
  await until(() => holds().length === 1)
  // Even at 5 frames or fewer, wait longer if an old one remains, to avoid flickering.
  a.ack(2)
  a.ack(3)
  expect(await settled()).toEqual([true])
  a.ack(6)
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])
})

test('does not stay paused even if the decoder holds a few frames during the pause', async () => {
  const { launcher, watch } = await setup({ holdMs: 0, drainMs: 50 })
  const a = watch()
  await a.live()
  const holds = () => launcher.last.got.filter((m) => m.type === 'hold').map((m) => m.on)
  launcher.last.frames(2, 3, ...deltas(5))
  await until(() => holds().length === 1)
  a.ack(3) // the remaining 3 frames come out only when the next frame arrives
  await until(() => holds().length === 2)
  expect(holds()).toEqual([true, false])
})

test('a network with a long round trip is not treated as behind', async () => {
  const { launcher, watch } = await setup({ holdMs: 100 })
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  // Use a long time so that a brief CI stall below is not later than this round trip.
  await sleep(2000)
  a.ack(1)
  launcher.last.frames(...deltas(8))
  await until(() => a.shown() === 9)
  await sleep(200)
  launcher.last.frames(4)
  await until(() => a.shown() === 10)
  a.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.count('hold')).toBe(0)
})

test('if a fast screen keeps up, does not pause even if a slow screen is behind for long', async () => {
  const { launcher, watch } = await setup({ holdMs: 50 })
  const fast = watch()
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3, ...deltas(9))
  await until(() => slow.shown() === 10 && fast.shown() === 10)
  fast.ack(10)
  await sleep(80)
  launcher.last.frames(4)
  await until(() => fast.shown() === 11)
  fast.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.count('hold')).toBe(0)
  fast.remove()
  await until(() => launcher.last.count('hold') === 1) // the remaining screen is behind
})

test('readjusts when a new screen joins or only the fast screen leaves during a pause', async () => {
  const { launcher, watch } = await setup()
  const holds = () => launcher.last.got.filter((m) => m.type === 'hold').map((m) => m.on)
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3, ...deltas(15))
  await until(() => holds().length === 1)
  const fresh = watch()
  await until(() => launcher.last.count('keyframe') === 1)
  expect(holds()).toEqual([true, false])
  fresh.remove()
  await until(() => holds().length === 3)
  expect(holds()).toEqual([true, false, true])
})

test('skips only for the slow screen, and the fast screen receives everything', async () => {
  const { launcher, watch } = await setup()
  const fast = watch()
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3)
  await until(() => slow.shown() === 1 && fast.shown() === 1)
  fast.ack(1)
  for (let i = 12; i <= 100; i += 11) {
    launcher.last.frames(...deltas(11))
    await until(() => fast.shown() === i)
    fast.ack(i)
  }
  expect(slow.shown()).toBe(46)
  expect(launcher.last.count('hold')).toBe(0)

  const asked = launcher.last.count('keyframe')
  slow.ack(40)
  launcher.last.frames(3) // still 6 frames behind, so they are skipped
  await until(() => fast.shown() === 101)
  expect(slow.shown()).toBe(46)
  slow.ack(41)
  await until(() => launcher.last.count('keyframe') === asked + 1)
  launcher.last.frames(4, 2, 3, 4)
  await until(() => fast.shown() === 104)
  expect(slow.kinds.slice(47)).toEqual([2, 3, 4])
})

test('a configuration changed during a pause is given before the keyframe on resuming', async () => {
  const { launcher, watch } = await setup()
  const fast = watch()
  const slow = watch()
  await slow.live()
  launcher.last.frames(2, 3, ...deltas(46), 2)
  launcher.last.hello({ width: 1280 }) // the state shows that all earlier frames were processed
  await until(() => slow.last()?.width === 1280)
  expect([fast.kinds.length, slow.kinds.length]).toEqual([47, 47]) // paused at one configuration and 46 frames
  slow.ack(46)
  launcher.last.frames(3)
  await until(() => slow.shown() === 47)
  expect(slow.kinds.slice(-2)).toEqual([2, 3])
})
