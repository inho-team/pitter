import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CliDevices } from '../src/cli/cli-devices.js'
import { openStore } from '../src/storage/store.js'
import { rig } from './cli-fixture.js'

const make = async () => {
  const t = await rig([{ name: 'mac', local: true }, { name: 'mini' }])
  const open = () => {
    const d = new CliDevices(t.store, t.hosts)
    d.start()
    return d
  }
  return { ...t, open, devices: open(), mini: t.ids[1]! }
}
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => vi.useRealTimers())

test('a pending login preserves the registration without allowing commands or renewing the token', async () => {
  const { devices, mini, store, hosts } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  let pending = true
  const reopened = new CliDevices(
    store,
    { on: hosts.on.bind(hosts), summaries: () => (pending ? [] : hosts.summaries()) },
    (id) => id === mini && pending,
  )
  reopened.start()
  expect(reopened.verify(token)).toBeUndefined()
  expect(reopened.list()).toMatchObject([{ hostId: mini, lastUsedAt: null }])
  pending = false
  expect(reopened.verify(token)?.hostId).toBe(mini)
})

test('a code works once, for 5 minutes, and for up to five tries', async () => {
  const { devices, mini } = await make()
  const { code, expiresAt } = devices.createCode(mini)
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
  expect(expiresAt).toBe(Date.now() + 5 * 60_000)
  expect(devices.needed).toBe(true)
  expect(devices.claim(code)).toEqual({ token: expect.stringMatching(/^[\w-]{43}$/), hostId: mini })
  expect(() => devices.claim(code)).toThrow(/code/i)

  const late = devices.createCode(mini).code
  vi.advanceTimersByTime(5 * 60_000 + 1)
  expect(() => devices.claim(late)).toThrow(/code/i)
  const guessed = devices.createCode(mini).code
  for (let i = 0; i < 5; i++) expect(() => devices.claim('ZZZZZZZZ')).toThrow(/code/i)
  expect(() => devices.claim(guessed)).toThrow(/code/i)
})

test('a token is tied to the device, only its hash is saved, and it still works after an app restart', async () => {
  const { devices, open, store, mini } = await make()
  expect(devices.needed).toBe(false)
  const { token } = devices.claim(devices.createCode(mini).code)
  const caller = { hostId: mini, local: false, everywhere: false }
  expect(devices.verify(token)).toEqual(caller)
  expect(open().verify(token)).toEqual(caller)
  for (const bad of [undefined, '', 'nope']) expect(devices.verify(bad)).toBeUndefined()
  expect(JSON.stringify(store.cliDevices.list())).not.toContain(token)
  expect(JSON.stringify(devices.list())).not.toMatch(/hash|token/i)
})

test('chat permission survives restart independently of full access', async () => {
  const { devices, open, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  devices.setPermission(mini, { otherChats: true })
  expect(open().verify(token)).toMatchObject({ everywhere: false, otherChats: true })
  devices.setPermission(mini, { everywhere: true })
  devices.setPermission(mini, { otherChats: false })
  expect(open().verify(token)).toMatchObject({ everywhere: true, otherChats: false })
})

test('registering again cuts the previous token and turns the permission off', async () => {
  const { devices, mini } = await make()
  const first = devices.claim(devices.createCode(mini).code).token
  devices.setPermission(mini, { everywhere: true })
  expect(devices.verify(first)).toMatchObject({ everywhere: true })
  const gone: string[] = []
  devices.on('revoked', (id: string) => gone.push(id))
  const second = devices.claim(devices.createCode(mini).code).token
  expect(gone).toEqual([mini])
  expect(devices.verify(first)).toBeUndefined()
  expect(devices.verify(second)).toMatchObject({ everywhere: false })
  expect(devices.list()).toHaveLength(1)
  devices.revoke(mini)
  expect(gone).toEqual([mini, mini])
  expect(devices.verify(second)).toBeUndefined()
  expect(devices.needed).toBe(false)
  // The switch of an unregistered device creates nothing.
  devices.setPermission(mini, { everywhere: true })
  expect(devices.list()).toEqual([])
})

test('deleting a device also removes its registration and code', async () => {
  const { devices, hosts, open, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  const { code } = devices.createCode(mini)
  const remaining = hosts.summaries().filter((h) => h.id !== mini)
  hosts.summaries = () => remaining
  hosts.emit('hosts', remaining)
  expect(devices.verify(token)).toBeUndefined()
  expect(() => devices.claim(code)).toThrow(/code/i)
  expect(open().list()).toEqual([])
})

const idleLimit = 30 * 86_400_000

test('an unused token expires exactly 30 days after registration', async () => {
  const { devices, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  vi.advanceTimersByTime(idleLimit)
  expect(devices.verify(token)).toBeUndefined()
  expect(devices.list()[0]!.lastUsedAt).toBeNull()
})

test('successful use renews the 30-day window, but an expired token cannot renew it', async () => {
  const { devices, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  for (let i = 0; i < 2; i++) {
    vi.advanceTimersByTime(idleLimit - 1)
    expect(devices.verify(token)?.hostId).toBe(mini)
    expect(devices.list()[0]!.lastUsedAt).toBe(Date.now())
  }
  const lastUsedAt = Date.now()
  vi.advanceTimersByTime(idleLimit)
  expect(devices.verify(token)).toBeUndefined()
  expect(devices.list()[0]!.lastUsedAt).toBe(lastUsedAt)
})

test('even an active token expires at 90 days after reopening and a fresh code still works', async () => {
  const { devices, mini, dir, hosts } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  const issued = Date.now()
  for (const day of [25, 50, 75]) {
    vi.setSystemTime(issued + day * 86_400_000)
    expect(devices.verify(token)?.hostId).toBe(mini)
  }
  const limit = issued + 90 * 86_400_000
  vi.setSystemTime(limit - 1)
  expect(devices.verify(token)?.hostId).toBe(mini)
  const store = openStore(dir)
  try {
    const reopened = new CliDevices(store, hosts)
    const { code } = reopened.createCode(mini)
    vi.setSystemTime(limit)
    expect(reopened.verify(token)).toBeUndefined()
    const replacement = reopened.claim(code)
    expect(reopened.verify(token)).toBeUndefined()
    expect(reopened.verify(replacement.token)?.hostId).toBe(mini)
  } finally {
    store.close()
  }
})

test('the last use is written only once a minute', async () => {
  const { devices, store, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  expect(devices.list()[0]!.lastUsedAt).toBeNull()
  const save = vi.spyOn(store.cliDevices, 'save')
  devices.verify(token)
  devices.verify(token)
  expect(save).toHaveBeenCalledTimes(1)
  expect(devices.list()[0]!.lastUsedAt).toBe(Date.now())
  vi.advanceTimersByTime(60_001)
  devices.verify(token)
  expect(save).toHaveBeenCalledTimes(2)
})

test('only registered remote devices may receive a CLI code', async () => {
  const { devices, ids } = await make()
  expect(() => devices.createCode(ids[0]!)).toThrow()
  expect(() => devices.createCode('missing')).toThrow()
  expect(devices.needed).toBe(false)
})

test('an invalid stored digest cannot authenticate or record a use', async () => {
  const { devices, store, mini } = await make()
  const { token } = devices.claim(devices.createCode(mini).code)
  const device = devices.list()[0]!
  store.cliDevices.save(mini, { ...device, tokenHash: 'truncated' }, device.createdAt)
  expect(devices.verify(token)).toBeUndefined()
  expect(devices.list()[0]?.lastUsedAt).toBeNull()
})
