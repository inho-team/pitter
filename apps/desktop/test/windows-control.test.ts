import { expect, test, vi } from 'vitest'
import { app, control } from '../../../packages/server/test/computer-fixture.js'
import { computerStop } from '../src/computer-stop.js'

// Only the registry is simulated. No Electron window, physical shortcut or OS input.
const keys = vi.hoisted(() => new Map<string, () => void>())
const registry = vi.hoisted(() => ({ available: true }))
const dialog = vi.hoisted(() => vi.fn(async () => ({ response: 0 })))
vi.mock('electron', () => ({
  app: { getLocale: () => 'en' },
  dialog: { showMessageBox: dialog },
  globalShortcut: {
    register: (key: string, stop: () => void) => {
      if (!registry.available || keys.has(key)) return false
      keys.set(key, stop)
      return true
    },
    unregister: (key: string) => keys.delete(key),
    isRegistered: (key: string) => keys.has(key),
  },
}))

const primary = 'Control+Alt+Shift+F10'
const escape = 'Control+Alt+Shift+Escape'

async function windows(conflict = false) {
  keys.clear()
  registry.available = true
  dialog.mockClear()
  if (conflict) keys.set(primary, vi.fn())
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  const guard = (() => {
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      return computerStop('unused', false).computerGuard!
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  })()
  const t = await control({ platform: 'win32', guard })
  t.world.apps = [app('Notepad', 10), app('Paint', 20)]
  return t
}

test.each([primary, escape])(
  '%s interrupts the active chat and revokes both approvals after a competing action is blocked',
  async (key) => {
    const { c, allowed, world, me, on, signal } = await windows()
    await allowed('Notepad')
    await allowed('Paint', 's2')
    await c.read({ ...on('Notepad'), shot: false }, me)
    await c.read({ ...on('Paint', 's2'), shot: false }, me)
    const type = (name: string, who: string) =>
      c.act({ ...on(name, who), action: { kind: 'type', text: 'AB' } }, me, signal)
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    world.act = async () => {
      if (world.sent.length > 1) throw new Error('Unexpected concurrent input')
      started.resolve()
      await release.promise
    }
    const active = type('Notepad', 's1')
    await Promise.race([started.promise, active])
    try {
      await expect(type('Paint', 's2')).rejects.toThrow('has control')
    } finally {
      keys.get(key)!()
      release.resolve()
      await expect(active).rejects.toThrow('stopped')
    }
    expect(world.sent.map((s) => s.action)).toEqual([{ kind: 'type', text: 'A' }])
    for (const session of ['s1', 's2'])
      expect(await c.status({ me: session }, me)).toMatchObject({
        guard: 'armed',
        paused: true,
        input: false,
        grants: [],
      })
    await expect(c.request('resume', { ...me, external: true })).rejects.toThrow('user')
    expect(dialog).not.toHaveBeenCalled()
    await expect(c.request('resume', me)).rejects.toThrow('user')
    await expect(type('Paint', 's2')).rejects.toThrow('stopped')
    dialog.mockResolvedValueOnce({ response: 1 })
    expect(await c.request('resume', me)).toEqual({ paused: false })
    await expect(type('Notepad', 's1')).rejects.toThrow('permission')
    expect(world.sent).toHaveLength(1)
  },
)

test('Windows shortcut conflict and registration loss block execution but leave observations available', async () => {
  const { c, world, me, on, signal, allowed } = await windows(true)
  await allowed('Notepad')
  const target = on('Notepad')
  const act = () => c.act({ ...target, action: { kind: 'key', key: 'A' } }, me, signal)
  expect(await c.status({ me: 's1' }, me)).toMatchObject({
    guard: 'unarmed',
    input: false,
    locked: false,
    accessibility: true,
  })
  await c.read({ ...target, shot: false }, me)
  await expect(act()).rejects.toThrow('not armed')
  keys.delete(primary)
  expect((await c.status({ me: 's1' }, me)).guard).toBe('armed')
  world.before = async () => {
    keys.delete(primary)
    registry.available = false
  }
  await expect(act()).rejects.toThrow('not armed')
  expect(world.sent).toHaveLength(0)
})

test('Windows read permission rejects every action during an upgrade and stop invalidates the pending card', async () => {
  const { c, world, me, on, signal, use, card, links } = await windows()
  const target = on('Notepad')
  const read = vi.spyOn(links.computer, 'read')
  const act = vi.spyOn(links.computer, 'act')
  await c.use({ ...target, reason: 'inspect', timeoutMs: 1 }, me, signal)
  c.answer((await card()).id, true)
  await c.windows(target, me)
  await c.read({ ...target, shot: true }, me)
  expect(read.mock.calls[0]?.[2]).toMatchObject({ shot: true })
  const upgrade = expect(use('Notepad')).rejects.toThrow('stopped')
  const pending = await card()
  expect(pending).toMatchObject({ access: 'computer:exec' })
  const at = { x: 1, y: 2 }
  for (const action of [
    { kind: 'click', at },
    { kind: 'action', element: 1, name: 'press' },
    { kind: 'set', element: 2, text: 'x' },
    { kind: 'type', text: 'x' },
    { kind: 'paste', text: 'x' },
    { kind: 'key', key: 'A' },
    { kind: 'scroll', at, to: 'down' },
    { kind: 'drag', fromAt: at, toAt: { x: 3, y: 4 } },
  ] as const)
    await expect(c.act({ ...target, action }, me, signal)).rejects.toThrow('computer:exec')
  await expect(c.open(target, me)).rejects.toThrow('computer:exec')
  expect(act).not.toHaveBeenCalled()
  expect(world.launched).toEqual([])
  expect((await c.status({ me: 's1' }, me)).grants).toMatchObject([{ access: 'computer:read' }])
  keys.get(escape)!()
  await upgrade
  c.resume()
  expect(() => c.answer(pending.id, true)).toThrow('ended')
  expect(c.snapshot().uses).toEqual([])
})

test('Windows resume does not restore a previously approved foreground action or bypass chat limits', async () => {
  const { c, allowed, world, me, on, signal, use } = await windows()
  world.apps.push(app('WindowsTerminal', 30))
  await expect(use('pid:30')).rejects.toThrow('cannot be controlled')
  await allowed('Notepad')
  await expect(use('Paint', 's1-cleared')).rejects.toThrow('another app')
  const front = () =>
    c.act({ ...on('Notepad'), action: { kind: 'key', key: 'A' }, front: { reason: 'focus', timeoutMs: 1 } }, me, signal)
  await c.read({ ...on('Notepad'), shot: false }, me)
  expect(await front()).toMatchObject({ state: 'waiting' })
  const first = c.snapshot().asks[0]!
  c.answer(first.id, true)
  keys.get(escape)!()
  dialog.mockResolvedValueOnce({ response: 1 })
  await c.request('resume', me)
  await allowed('Notepad')
  await c.read({ ...on('Notepad'), shot: false }, me)
  expect(await front()).toMatchObject({ state: 'waiting' })
  const next = c.snapshot().asks[0]!
  expect(next.id).not.toBe(first.id)
  expect(next.kind).toBe('front')
  expect(world.sent).toEqual([])
  vi.useFakeTimers()
  try {
    vi.setSystemTime(Date.now() + 30 * 60_000)
    expect(() => c.answer(next.id, true)).toThrow('ended')
    expect((await c.status({ me: 's1' }, me)).grants).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})
