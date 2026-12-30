import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { mountAdminLockRoutes } from '../src/remote/admin-lock-routes.js'
import { beforeEach, expect, test } from 'vitest'
import { AdminLock } from '../src/remote/admin-lock.js'
import { RemoteAccess } from '../src/remote/remote.js'
import { openStore, type Store } from '../src/storage/store.js'

const PIN = '482913'
let dir: string
let store: Store
let remote: RemoteAccess
let lock: AdminLock
let now = 1_000_000
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'krill-lock-'))
  store = openStore(dir)
  remote = new RemoteAccess(store)
  lock = new AdminLock(store, remote, () => now)
  for (const id of ['d1', 'd2']) store.saveDevice({ id, name: id, createdAt: 1, tokenHash: id })
})
const wrong = (id: string) => lock.unlockWithPin(id, '000000').catch((e: { code: string }) => e.code)

const putPin = (pin: string, currentPin?: string) => {
  const app = new Hono()
  mountAdminLockRoutes(app, lock)
  return app.request('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin, currentPin }) })
}

test.each([undefined, '839215', 'abc'])('rejects current PIN %s without changing any locks', async (currentPin) => {
  expect((await putPin(PIN)).status).toBe(200)
  const saved = store.getSetting('adminPin', null)
  const { token } = await lock.unlockWithPin('d1', PIN)
  for (let i = 0; i < 5; i++) await wrong('d2')
  const before = lock.status()
  expect((await putPin('905271', currentPin)).status).toBe(currentPin === 'abc' ? 400 : 403)
  expect(store.getSetting('adminPin', null)).toEqual(saved)
  expect(lock.status()).toEqual(before)
  expect(lock.isUnlocked('d1', token)).toBe(true)
})

test('only the current PIN authorizes replacement and successful replacement closes open locks', async () => {
  expect((await putPin(PIN)).status).toBe(200)
  const { token } = await lock.unlockWithPin('d1', PIN)
  expect((await putPin('905271', PIN)).status).toBe(200)
  expect(lock.isUnlocked('d1', token)).toBe(false)
  await expect(lock.unlockWithPin('d1', PIN)).rejects.toMatchObject({ code: 'pin_wrong' })
  await expect(lock.unlockWithPin('d1', '905271')).resolves.toBeDefined()
})

test('concurrent first registrations cannot overwrite one another', async () => {
  const results = await Promise.all([putPin(PIN), putPin('905271')])
  expect(results.map((r) => r.status).sort()).toEqual([200, 403])
})

test('the right PIN unlocks only that device for 10 minutes', async () => {
  await lock.setPin(PIN)
  const { token, expiresAt } = await lock.unlockWithPin('d1', PIN)
  expect(expiresAt).toBe(now + 600_000)
  expect(lock.isUnlocked('d1', token)).toBe(true)
  expect(lock.isUnlocked('d2', token)).toBe(false)
  expect(lock.isUnlocked('d1', undefined)).toBe(false)
  now += 600_001
  expect(lock.isUnlocked('d1', token)).toBe(false)
})

test('five wrong tries lock it even when sent at once, and it stays locked after a restart', async () => {
  await lock.setPin(PIN)
  const codes = await Promise.all(Array.from({ length: 20 }, () => wrong('d1')))
  expect(codes.filter((c) => c === 'pin_wrong')).toHaveLength(5)
  expect(codes.filter((c) => c === 'pin_locked')).toHaveLength(15)
  const again = new AdminLock(store, remote)
  await expect(again.unlockWithPin('d1', PIN)).rejects.toMatchObject({
    code: 'pin_locked',
    message: expect.stringContaining('server computer'),
  })
  await expect(again.unlockWithPin('d2', PIN)).resolves.toBeDefined()
  again.resetDevice('d1')
  await expect(again.unlockWithPin('d1', PIN)).resolves.toBeDefined()
})

test('tells how many tries are left, and a right PIN brings back all five', async () => {
  await lock.setPin(PIN)
  await wrong('d1')
  await wrong('d1')
  expect(lock.unlockStatus('d1')).toEqual({ pinSet: true, pinLocked: false, triesLeft: 3, passkey: false })
  await lock.unlockWithPin('d1', PIN)
  expect(lock.unlockStatus('d1').triesLeft).toBe(5)
})

test('cannot be unlocked without a PIN', async () => {
  await expect(lock.unlockWithPin('d1', PIN)).rejects.toMatchObject({
    code: 'pin_not_set',
    message: expect.stringContaining('server computer'),
  })
  expect(lock.status()).toMatchObject({ pinSet: false })
})

test.each<[string, () => unknown]>([
  ['changing the PIN', () => lock.setPin('905271', PIN)],
  ['clearing the PIN', () => lock.clearPin()],
  ['revoking the device', () => remote.revoke('d1')],
  ['locking it directly', () => lock.lock('d1')],
])('%s ends the unlock at once', async (_name, act) => {
  await lock.setPin(PIN)
  const { token } = await lock.unlockWithPin('d1', PIN)
  await act()
  expect(lock.isUnlocked('d1', token)).toBe(false)
})

test('does not unlock if the PIN changes or the device is revoked during the check', async () => {
  await lock.setPin(PIN)
  const a = lock.unlockWithPin('d1', PIN)
  lock.clearPin()
  await expect(a).rejects.toMatchObject({ code: 'pin_wrong' })
  await lock.setPin(PIN)
  const b = lock.unlockWithPin('d1', PIN)
  remote.revoke('d1')
  await expect(b).rejects.toMatchObject({ code: 'pin_wrong' })
  expect(store.deviceLocks.list()).toEqual([])
})

test('the Mac window sees whether each device is locked, and setting a new PIN locks them all', async () => {
  await lock.setPin(PIN)
  for (let i = 0; i < 5; i++) await wrong('d1')
  expect(lock.status()).toEqual({
    pinSet: true,
    devices: [
      { id: 'd1', pinLocked: true, passkeys: 0 },
      { id: 'd2', pinLocked: false, passkeys: 0 },
    ],
  })
  await lock.setPin('905271', PIN)
  expect(lock.status().devices[0]!.pinLocked).toBe(false)
})

test('the PIN and the unlock token are not left in files', async () => {
  await lock.setPin(PIN)
  const { token } = await lock.unlockWithPin('d1', PIN)
  const saved = readdirSync(dir)
    .map((f) => readFileSync(join(dir, f), 'latin1'))
    .join('')
  expect(saved).toContain('adminPin')
  expect(saved).not.toContain(PIN)
  expect(saved).not.toContain(token)
})

test('each phone Drive opening requires a new device-bound unlock without closing other admin tools', async () => {
  await lock.setPin(PIN)
  const { token } = await lock.unlockWithPin('d1', PIN)
  expect(lock.openDrive('d2', token)).toBe(false)
  expect(lock.openDrive('d1', token)).toBe(true)
  expect(lock.openDrive('d1', token)).toBe(false)
  expect(lock.isUnlocked('d1', token)).toBe(true)
  const next = await lock.unlockWithPin('d1', PIN)
  expect(lock.openDrive('d1', next.token)).toBe(true)
})
