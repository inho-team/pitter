import type { ComputerAction } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { FrameStale } from '../src/computer/computer-errors.js'
import { localComputer } from '../src/computer/local-computer.js'
import { control } from './computer-fixture.js'

afterEach(() => void vi.useRealTimers())

const failure = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  )
const at = { x: 20, y: 3 }
const POINTS: ComputerAction[] = [
  { kind: 'click', at },
  { kind: 'scroll', at, to: 'down' },
  { kind: 'drag', fromAt: at, toAt: { x: 40, y: 3 } },
]
const click = POINTS[0]!

async function opened(over: Parameters<typeof control>[0] = {}) {
  const t = await control(over)
  await t.allowed()
  const n = t.on('Numbers')
  const read = (shot = true) => t.c.read({ ...n, shot }, t.me)
  const act = (action: ComputerAction, more: { frame?: string; front?: false } = {}) => {
    const { front, ...rest } = more
    return t.c.act(
      { ...n, action, ...rest, ...(front === false ? {} : { front: { reason: 'focus', timeoutMs: 20 } }) },
      t.me,
      t.signal,
    )
  }
  /** Sends an action and lets the user allow it. */
  const allow = async (action: ComputerAction, more: { frame?: string } = {}) => {
    const first = await act(action, more)
    if (first.state !== 'waiting') return first
    t.c.answer((await t.card()).id, true)
    return act(action, more)
  }
  return { ...t, n, read, act, allow }
}

test.each(POINTS)('$kind at a place on the screen needs a read first and works once', async (action) => {
  const t = await opened()
  // The elements are known, but no read gave a layout.
  t.world.layout = undefined
  expect((await t.read()).layout).toBeUndefined()
  expect(await failure(t.act(action))).toMatchObject({ status: 409, code: 'frame_stale' })
  // The user is not asked about an action that cannot be sent.
  expect(t.c.snapshot().asks).toEqual([])

  t.world.layout = 'b'.repeat(64)
  for (const shot of [false, true])
    expect((await t.read(shot)).layout).toMatchObject({ digest: 'b'.repeat(64), ttlMs: 60_000 })
  expect(await t.allow(action)).toMatchObject({ state: 'sent' })
  expect(t.world.layouts).toEqual(['b'.repeat(64)])

  // The window after the action has new element numbers but gives no new place to point at.
  expect(await failure(t.act(action))).toMatchObject({ code: 'frame_stale' })
  expect(t.world.sent).toHaveLength(1)
})

test('every action in the window ends the layout, whether it worked or not', async () => {
  const t = await opened()
  const others: ComputerAction[] = [
    { kind: 'click', element: 1 },
    { kind: 'key', key: 'Tab' },
    { kind: 'paste', text: 'a' },
  ]
  for (const other of others) {
    await t.read()
    await t.act(other, { front: false })
    expect(await failure(t.act(click))).toMatchObject({ code: 'frame_stale' })
  }
  await t.read()
  await t.c.open(t.n, t.me)
  expect(await failure(t.act(click))).toMatchObject({ code: 'frame_stale' })

  await t.read()
  t.world.act = async () => {
    throw new Error('broken')
  }
  await expect(t.act({ kind: 'click', element: 1 }, { front: false })).rejects.toThrow()
  t.world.act = undefined
  await expect(t.act(click)).rejects.toThrow()
  expect(t.world.layouts.filter(Boolean)).toEqual([])
})

test('a layout belongs to its window, and --frame picks the read', async () => {
  const t = await opened()
  const first = (await t.read()).layout!
  const second = (await t.read()).layout!
  expect(second.id).not.toBe(first.id)
  expect(await failure(t.act(click, { frame: first.id }))).toMatchObject({ code: 'frame_stale' })
  t.world.window = 2
  t.world.layout = 'c'.repeat(64)
  const other = (await t.read()).layout!
  // The newest read is used when the request names no window.
  expect(await failure(t.act(click, { frame: second.id }))).toMatchObject({ code: 'frame_stale' })
  expect(await t.allow(click, { frame: other.id })).toMatchObject({ state: 'sent' })
  expect(t.world.layouts).toEqual(['c'.repeat(64)])
})

test('a layout ends after a minute, but not while the user decides about an action that came in time', async () => {
  const t = await opened()
  const start = Date.now()
  vi.setSystemTime(start)
  await t.read()
  vi.setSystemTime(start + 60_000)
  expect(await failure(t.act(click))).toMatchObject({ code: 'frame_stale' })

  await t.read()
  vi.setSystemTime(start + 119_000)
  expect(await t.act(click)).toMatchObject({ state: 'waiting' })
  vi.setSystemTime(start + 200_000)
  expect(await t.act(click)).toMatchObject({ state: 'waiting' })
  // Another place was not part of that request.
  expect(await failure(t.act({ kind: 'click', at: { x: 1, y: 1 } }))).toMatchObject({ code: 'frame_stale' })
  t.c.answer((await t.card()).id, true)
  expect(await t.act(click)).toMatchObject({ state: 'sent' })

  await t.read()
  expect(await t.act(click)).toMatchObject({ state: 'waiting' })
  vi.setSystemTime(start + 200_000 + 5 * 60_000)
  expect(await failure(t.act(click))).toMatchObject({ code: 'frame_stale' })
})

test('a read during the approval makes the older coordinates stale', async () => {
  let approve: (state: 'approved') => void = () => {}
  const wait = vi.fn(() => new Promise<'approved'>((resolve) => void (approve = resolve)))
  const t = await opened({ approvals: { wait } as never })
  await t.read()
  expect(await t.act(click)).toMatchObject({ state: 'waiting' })
  t.c.answer((await t.card()).id, true)
  const going = failure(t.act(click))
  await vi.waitFor(() => expect(wait).toHaveBeenCalled())
  await t.read()
  approve('approved')
  expect(await going).toMatchObject({ code: 'frame_stale' })
  expect(t.world.sent).toEqual([])
})

test('a window that changed on the device is told apart from a missing permission and from an unknown result', async () => {
  const reply = vi.fn(async (): Promise<object> => ({ refused: true, layoutStale: true }))
  const act = () =>
    localComputer(reply).act(
      { bundle: 'com.apple.Numbers', expectedLayout: 'a'.repeat(64) },
      { app: 'pid:10', window: 1, front: true },
      click,
      () => {},
    )
  await expect(act()).rejects.toMatchObject({ status: 409, code: 'frame_stale' })
  expect(reply).toHaveBeenCalledWith(
    expect.objectContaining({ op: 'act', expectedLayout: 'a'.repeat(64) }),
    expect.any(Function),
  )
  reply.mockResolvedValue({ refused: true })
  await expect(act()).rejects.toMatchObject({ status: 403 })
})

test('the timeline keeps the refusal, never the layout', async () => {
  const t = await opened()
  const { layout } = await t.read()
  await t.act(click)
  t.c.answer((await t.card()).id, true)
  t.world.before = async () => {
    throw new FrameStale()
  }
  expect(await failure(t.act(click))).toMatchObject({ status: 409, code: 'frame_stale' })
  const { events } = t.c.timeline.page({ hostId: t.mac, sessionId: 's1' })
  expect(events.at(-1)).toMatchObject({ result: 'refused', resultCode: 'stale' })
  const kept = JSON.stringify(events) + t.logs.join('\n')
  expect(kept).not.toContain(layout!.digest)
  expect(kept).not.toContain(layout!.id)
})
