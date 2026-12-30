import { expect, test, vi } from 'vitest'
import { control } from './computer-fixture.js'

test('one root chat reserves one app including pending cards and reconsidered refusals', async () => {
  const { c, use, card, mac, allowed } = await control()
  const first = use('Numbers')
  const ask = await card()
  await expect(use('mail', 's1-cleared')).rejects.toThrow('another app')
  const denied = expect(first).rejects.toThrow('refused')
  c.answer(ask.id, false)
  await denied
  const id = c.snapshot().uses[0]!.id
  await allowed('mail')
  expect(() => c.permit(id)).toThrow('another app')
  c.stop({ hostId: mac, sessionId: 's1' })
  c.permit(id)
  expect(c.snapshot().uses).toMatchObject([{ state: 'allowed', app: { name: 'Numbers' } }])
})

test('default approval allows observations but no changes or foreground requests', async () => {
  const { c, me, on, signal, world } = await control()
  const n = on('Numbers')
  await c.use({ ...n, reason: 'inspect', timeoutMs: 1 }, me, signal)
  const card = c.snapshot().asks[0]!
  c.answer(card.id, true)
  await c.read({ ...n, shot: true }, me)
  await c.windows(n, me)
  expect((await c.wait({ ...n, until: { kind: 'text', value: 'Save' }, timeoutMs: 5 }, me, signal)).found).toBe(true)
  for (const action of [
    { kind: 'click', element: 1 },
    { kind: 'type', text: 'x' },
    { kind: 'set', element: 2, text: 'x' },
  ] as const) {
    await expect(c.act({ ...n, action, front: { reason: 'edit', timeoutMs: 1 } }, me, signal)).rejects.toThrow(
      'computer:exec',
    )
  }
  await expect(c.open(n, me)).rejects.toThrow('computer:exec')
  expect(c.snapshot().asks).toEqual([])
  expect(world.sent).toEqual([])
  expect(card).toMatchObject({ access: 'computer:read' })
})

test('the global stop blocks typing before dispatch and ends every grant', async () => {
  const { c, allowed, world, me, on, signal } = await control()
  await allowed()
  await allowed('mail', 's2')
  await c.read({ ...on('Numbers'), shot: false }, me)
  await c.read({ ...on('mail', 's2'), shot: false }, me)
  world.before = async () => world.stop()
  await expect(c.act({ ...on('Numbers'), action: { kind: 'type', text: '👩‍💻AB' } }, me, signal)).rejects.toThrow(
    'stopped',
  )
  expect(world.sent).toEqual([])
  expect(c.snapshot()).toEqual({ guard: 'armed', paused: true, asks: [], uses: [] })
  await expect(c.use({ ...on('mail', 's2'), reason: 'read', timeoutMs: 1 }, me, signal)).rejects.toThrow('stopped')
  c.resume()
  await expect(c.act({ ...on('Numbers'), action: { kind: 'click', element: 1 } }, me, signal)).rejects.toThrow(
    'permission',
  )
})

test('the dispatch guard rechecks secure input, recovers and rejects unarmed launches', async () => {
  const { c, allowed, world, me, on, signal } = await control()
  await allowed()
  const n = on('Numbers')
  await c.read({ ...n, shot: false }, me)
  const act = () => c.act({ ...n, action: { kind: 'key', key: 'A' } }, me, signal)
  world.guard = 'unarmed'
  await expect(c.open(n, me)).rejects.toThrow('not armed')
  await expect(act()).rejects.toThrow('not armed')
  world.guard = 'armed'
  world.before = async () => {
    world.guard = 'secure'
  }
  await expect(act()).rejects.toThrow('Secure')
  expect(world.sent).toHaveLength(0)
  world.guard = 'armed'
  await c.read({ ...n, shot: false }, me)
  world.before = undefined
  await act()
  expect(world.sent).toHaveLength(1)
})

test('a late user confirmation cannot resume past a newer emergency stop', async () => {
  let stopAgain = false
  const { c, me, world } = await control({
    confirm: async () => {
      if (stopAgain) world.stop()
      return true
    },
  })
  expect(await c.request('stop', me)).toEqual({ paused: true })
  stopAgain = true
  await expect(c.request('resume', me)).rejects.toThrow('stopped')
  expect(c.isPaused()).toBe(true)
  stopAgain = false
  expect(await c.request('resume', me)).toEqual({ paused: false })
})

test('an exec upgrade requires a separate answer and refusing it leaves the read grant intact', async () => {
  const { c, me, on, signal, world } = await control()
  const n = on('Numbers')
  const q = { ...n, reason: 'inspect', timeoutMs: 1 }
  await c.use(q, me, signal)
  c.answer(c.snapshot().asks[0]!.id, true)
  await c.use({ ...q, access: 'computer:exec' }, me, signal)
  const upgrade = c.snapshot().asks[0]!
  expect(upgrade).toMatchObject({ access: 'computer:exec' })
  c.answer(upgrade.id, false)
  await c.read({ ...n, shot: false }, me)
  await expect(c.open(n, me)).rejects.toThrow('computer:exec')
  expect(world.launched).toEqual([])
})

test('an armed local device never authorizes input on a remote target', async () => {
  const { c, me, signal, on, world } = await control()
  const n = { ...on('Numbers'), host: 'mini' }
  await expect(
    c.use({ ...n, access: 'computer:exec', reason: 'edit', timeoutMs: 1 }, me, signal),
  ).rejects.toMatchObject({ status: 403 })
  expect(c.snapshot().asks).toEqual([])
  expect(world.sent).toEqual([])
})

test('only one foreground action runs and stop cancels pending cards and running actions', async () => {
  const { c, me, on, signal, world, allowed, card } = await control()
  await allowed()
  await allowed('mail', 's2')
  await c.read({ ...on('Numbers'), shot: false }, me)
  await c.read({ ...on('mail', 's2'), shot: false }, me)
  const front = (app: string, who: string) =>
    c.act(
      { ...on(app, who), action: { kind: 'key', key: 'A' }, front: { reason: 'focus', timeoutMs: 5000 } },
      me,
      signal,
    )
  const release = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  world.act = async () => {
    started.resolve()
    await release.promise
  }
  const first = front('Numbers', 's1')
  c.answer((await card()).id, true)
  await started.promise
  const second = front('mail', 's2')
  c.answer((await card()).id, true)
  await expect(second).rejects.toThrow('foreground')
  const pending = front('mail', 's2')
  const id = (await card()).id
  world.stop()
  release.resolve()
  await Promise.all([expect(first).rejects.toThrow('stopped'), expect(pending).rejects.toThrow('stopped')])
  c.resume()
  expect(() => c.answer(id, true)).toThrow('ended')
  expect(world.sent).toHaveLength(1)
})

test('noninteractive callers can reuse existing permissions but cannot prompt', async () => {
  const { c, me, allowed, signal, on } = await control()
  const caller = { ...me, external: true }
  const q = { ...on('Numbers'), reason: 'read', timeoutMs: 1 }
  await expect(c.use(q, caller, signal)).rejects.toThrow('Interactive')
  await allowed()
  await c.read({ ...on('Numbers'), shot: false }, me)
  expect((await c.use(q, caller, signal)).state).toBe('allowed')
  await expect(
    c.act(
      { ...on('Numbers'), action: { kind: 'key', key: 'A' }, front: { reason: 'menu', timeoutMs: 1 } },
      caller,
      signal,
    ),
  ).rejects.toThrow('Interactive')
  expect(c.snapshot().asks).toEqual([])
})

test('unexpected focus changes never report a partial string as confirmed', async () => {
  const { c, me, allowed, on, signal, world } = await control()
  await allowed()
  await c.read({ ...on('Numbers'), shot: false }, me)
  world.act = async () => ({ front: true, verified: false })
  const result = await c.act({ ...on('Numbers'), action: { kind: 'type', text: 'ABC' } }, me, signal)
  expect(result).toMatchObject({ state: 'sent', verified: false })
  expect(world.sent).toHaveLength(1)
})

test('an idle grant cannot send input before the next periodic sweep', async () => {
  const { c, me, on, signal, allowed, world } = await control()
  await allowed()
  vi.useFakeTimers()
  try {
    vi.setSystemTime(Date.now() + 30 * 60_000)
    await expect(c.act({ ...on('Numbers'), action: { kind: 'key', key: 'A' } }, me, signal)).rejects.toThrow(
      'permission',
    )
    expect(world.sent).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

test('an expired card cannot grant access before the next periodic sweep', async () => {
  const { c, me, on, signal } = await control()
  await c.use({ ...on('mail'), reason: 'inspect', timeoutMs: 1 }, me, signal)
  const card = c.snapshot().asks[0]!
  vi.useFakeTimers()
  try {
    vi.setSystemTime(Date.now() + 30 * 60_000)
    expect(() => c.answer(card.id, true)).toThrow('ended')
    expect(c.snapshot().uses).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

test('a locked screen or lost accessibility blocks actions and launches before dispatch', async () => {
  const { c, links, me, on, signal, allowed, world } = await control()
  await allowed()
  await allowed('com.apple.Pages', 's2')
  await c.read({ ...on('Numbers'), shot: false }, me)
  const info = vi.spyOn(links.computer, 'info')
  for (const locked of [true, false]) {
    info.mockResolvedValue({ platform: 'darwin', locked, missing: locked ? [] : ['accessibility'] })
    expect((await c.status({ me: 's1' }, me)).input).toBe(false)
    const reason = locked ? /locked/ : /accessibility/i
    await expect(c.act({ ...on('Numbers'), action: { kind: 'key', key: 'A' } }, me, signal)).rejects.toThrow(reason)
    await expect(c.open(on('com.apple.Pages', 's2'), me)).rejects.toThrow(reason)
  }
  expect(world.sent).toEqual([])
  expect(world.launched).toEqual([])
})

test('an unavailable device check or a stop during the check prevents launch', async () => {
  const { c, links, me, on, allowed, world } = await control()
  await allowed('com.apple.Pages')
  const open = () => c.open(on('com.apple.Pages'), me)
  vi.spyOn(links.computer, 'info')
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(async () => {
      world.stop()
      return { platform: 'darwin', locked: false, missing: [] }
    })
  await expect(open()).rejects.toThrow(/Cannot confirm/)
  await expect(open()).rejects.toThrow(/stopped/)
  expect(world.launched).toEqual([])
})

test('one viewer takes over between segments, keeps the grant and must return control before another action', async () => {
  const { c, allowed, world, me, on, signal, mac } = await control()
  await allowed()
  const owner = Symbol()
  const other = Symbol()
  const releases: string[] = []
  c.on('release-input', (host) => releases.push(host))
  world.act = async () => {
    expect(c.control.input(mac, owner)).toBe(false)
    expect(c.control.take(mac, owner)).toBe(true)
    expect(c.control.input(mac, owner)).toBe(false)
    expect(c.control.take(mac, other)).toBe(false)
  }
  await c.read({ ...on('Numbers'), shot: false }, me)
  const type = () => c.act({ ...on('Numbers'), action: { kind: 'type', text: 'AB' } }, me, signal)
  await expect(type()).rejects.toMatchObject({ status: 409 })
  expect(world.sent).toHaveLength(1)
  expect(releases).toContain(mac)
  expect(c.control.input(mac, owner)).toBe(true)
  expect(c.control.input(mac, other)).toBe(false)
  await expect(type()).rejects.toMatchObject({ status: 409 })
  await expect(c.open(on('Numbers'), me)).rejects.toMatchObject({ status: 409 })
  expect(c.control.give(mac, other)).toBe(false)
  expect(c.control.give(mac, owner)).toBe(true)
  world.act = async () => {}
  await expect(type()).rejects.toMatchObject({ status: 400 })
  await c.read({ ...on('Numbers'), shot: false }, me)
  expect((await type()).state).toBe('sent')
  c.pause()
  expect(c.control.take(mac, owner)).toBe(false)
})

test('handover waits for a viewer and a chat stop cancels the request even after disconnect', async () => {
  const { c, allowed, me, on, mac } = await control()
  await allowed()
  const owner = Symbol()
  await expect(c.handover({ ...on('Numbers'), reason: 'Confirm on screen' }, me)).resolves.toEqual({ waiting: true })
  expect(c.control.status(mac)).toMatchObject({ state: 'waiting', reason: 'Confirm on screen' })
  expect(c.control.input(mac, owner)).toBe(false)
  expect(c.control.take(mac, owner)).toBe(true)
  c.control.disconnected(mac, owner)
  expect(c.control.input(mac, owner)).toBe(false)
  await expect(c.open(on('Numbers'), me)).rejects.toMatchObject({ status: 409 })
  c.stop({ hostId: mac, sessionId: 's1' })
  expect(c.control.status(mac)).toEqual({ state: 'idle' })
  expect(c.control.take(mac, owner)).toBe(false)
  expect(c.snapshot().controls).toBeUndefined()
})

test('activity identifies the button without broadcasting the window title, field value or input', async () => {
  const { c, allowed, me, on, mac, world, signal } = await control()
  await allowed()
  const app = on('Numbers')
  await c.read({ ...app, shot: false }, me)
  const seen: unknown[] = []
  world.act = async () => {
    seen.push(c.control.status(mac, Symbol()))
    expect(JSON.stringify(c.snapshot().controls)).not.toMatch(/secret|private input/)
  }
  await c.act({ ...app, action: { kind: 'click', element: 1 } }, me, signal)
  await c.act({ ...app, action: { kind: 'set', element: 2, text: 'private input' } }, me, signal)
  expect(seen[0]).toMatchObject({ state: 'ai', target: 'button Save' })
  expect(JSON.stringify(seen)).not.toMatch(/secret|private input/)
})

test('handing over invalidates pending foreground approvals without revoking app permission', async () => {
  const { c, allowed, me, on, mac, card, world, signal } = await control()
  await allowed()
  const app = on('Numbers')
  await c.read({ ...on('Numbers'), shot: false }, me)
  const pending = c.act(
    { ...app, action: { kind: 'key', key: 'A' }, front: { reason: 'focus', timeoutMs: 5000 } },
    me,
    signal,
  )
  const ask = await card()
  const rejected = expect(pending).rejects.toMatchObject({ status: 409 })
  await c.handover({ ...app, reason: 'Confirm on screen' }, me)
  const owner = Symbol()
  expect(c.control.take(mac, owner)).toBe(true)
  expect(c.control.give(mac, owner)).toBe(true)
  expect(() => c.answer(ask.id, true)).toThrow('ended')
  await rejected
  expect(world.sent).toEqual([])
  await expect(c.open(app, me)).resolves.toMatchObject({ opened: false })
})
