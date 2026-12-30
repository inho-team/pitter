import { ComputerPolicies } from '../src/computer/computer-policy.js'
import { expect, test, vi } from 'vitest'
import { control, app } from './computer-fixture.js'

test('secure input suppresses screenshots, even if activated while reading', async () => {
  const { c, allowed, on, me, world } = await control()
  await allowed()
  world.read = async () => {
    world.guard = 'secure'
  }
  const result = await c.read({ ...on('Numbers'), shot: true }, me)
  expect(result.shot).toBeNull()
  expect(result.shotFailed).toContain('Secure')
})
test('read, deny and hard blocks override broader policies', async () => {
  const { c, links, mac, on, me, signal, use, store } = await control()
  links.updatePolicy(mac, { appId: 'COM.APPLE.Numbers', mode: 'read' }, 'admin')
  expect(new ComputerPolicies(store, () => {}).resolve(mac, 'com.apple.numbers')?.mode).toBe('read')
  const q = { ...on('Numbers'), reason: 'check', timeoutMs: 1 }
  expect((await c.use(q, me, signal)).state).toBe('allowed')
  await expect(use()).rejects.toThrow('read-only')
  links.updatePolicy(mac, { appId: 'com.apple.*', mode: 'deny' }, 'admin')
  await expect(c.read({ ...on('Numbers'), shot: false }, me)).rejects.toThrow('blocked')
  expect(c.snapshot().uses).toEqual([])
  expect(() =>
    links.updatePolicy(mac, { appId: 'com.apple.terminal', mode: 'exec-allow', minutes: 1 }, 'admin'),
  ).toThrow('always blocked')
  await expect(use('Terminal')).rejects.toThrow('pitter terminal')
})
test('temporary permissions expire even when busy, still require foreground consent and honor secure input', async () => {
  const { c, links, mac, on, me, use, signal, world } = await control({ approveAction: false })
  const clock = vi.spyOn(Date, 'now')
  const now = Date.now()
  try {
    links.updatePolicy(mac, { appId: 'com.apple.numbers', mode: 'exec-allow', minutes: 30 }, 'admin')
    expect((await use()).state).toBe('allowed')
    await c.read({ ...on('Numbers'), shot: false }, me)
    const action = { ...on('Numbers'), action: { kind: 'key' as const, key: 'A' } }
    expect((await c.act(action, me, signal)).state).toBe('sent')
    world.guard = 'secure'
    await expect(c.act(action, me, signal)).rejects.toThrow('Secure')
    world.guard = 'armed'
    expect((await c.act({ ...action, front: { reason: 'focus', timeoutMs: 1 } }, me, signal)).state).toBe('waiting')
    clock.mockReturnValue(now + 31 * 60000)
    expect(
      (await c.use({ ...on('Numbers'), access: 'computer:exec', timeoutMs: 1, reason: 'again' }, me, signal)).state,
    ).toBe('waiting')
    expect(c.snapshot().asks[0]?.kind).toBe('use')
  } finally {
    clock.mockRestore()
  }
})
test('screenshots stay withheld when a sensitive app is running', async () => {
  const { c, world, on, allowed, me } = await control()
  await allowed()
  world.apps.push(app('com.1Password.helper', 33))
  expect((await c.read({ ...on('Numbers'), shot: true }, me)).shotFailed).toContain('sensitive')
})

test('answering an execution request with read-only access never reports an execution grant', async () => {
  const { c, links, mac, card, use } = await control()
  const pending = use()
  const ask = await card()
  links.updatePolicy(mac, { appId: ask.app.id, askId: ask.id, mode: 'read' }, 'admin')
  c.answer(ask.id, true)
  await expect(pending).rejects.toThrow('blocked')
  expect(c.snapshot().uses).toMatchObject([{ access: 'computer:read', policy: { mode: 'read' } }])
})
test('a custom title is forwarded only to the selected host and never logged', async () => {
  const { links, mac, mini, c, logs, world, allowed, on, me } = await control()
  await allowed()
  const rule = { appId: 'com.example.*', title: 'private.*' }
  links.updatePolicy(mac, { ...rule, mode: 'deny' }, 'admin')
  expect(c.masks(mac)).toContainEqual(rule)
  expect(c.masks(mini)).not.toContainEqual(rule)
  expect(logs.join(' ')).not.toContain(rule.title)
  world.apps.push(app('com.example.notes', 18))
  expect((await c.read({ ...on('Numbers'), shot: true }, me)).shotFailed).toContain('sensitive')
})
