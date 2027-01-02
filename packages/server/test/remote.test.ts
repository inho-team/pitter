import { WsTickets } from '../src/app/ws-ticket.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RemoteAccess, watchDevices } from '../src/remote/remote.js'
import { openStore } from '../src/storage/store.js'

const make = () => {
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-remote-')))
  return { store, remote: new RemoteAccess(store) }
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => vi.useRealTimers())

test('code is single use', () => {
  const { remote } = make()
  const { code } = remote.createCode()
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
  const first = remote.claim(code, 'iPhone')
  expect(first.token).toHaveLength(43)
  expect(() => remote.claim(code, 'iPad')).toThrow(/code/i)
})

test('code expires after 5 minutes', () => {
  const { remote } = make()
  const { code, expiresAt } = remote.createCode()
  expect(expiresAt).toBe(Date.now() + 5 * 60_000)
  vi.advanceTimersByTime(5 * 60_000 + 1)
  expect(() => remote.claim(code, 'iPhone')).toThrow(/code/i)
})

test('five wrong guesses throttle only the source and leave invitations usable', () => {
  const { remote } = make()
  const { code } = remote.createCode()
  for (let i = 0; i < 5; i++) expect(() => remote.claim('ZZZZZZZZ', 'x')).toThrow()
  expect(() => remote.claim(code, 'iPhone')).toThrow(/code/i)
  const other = remote.createCode()
  expect(remote.claim(other.code, 'second', undefined, 'other').token).toBeTruthy()
  expect(() => remote.claim(code, 'first')).toThrow()
  vi.advanceTimersByTime(30001)
  expect(remote.claim(code, 'first').token).toBeTruthy()
})

test('a verified phone behind the same tunnel keeps its own pairing budget', () => {
  const { remote } = make()
  const { code } = remote.createCode()
  const claim = (value: string, key: string) => remote.claim(value, 'phone', key, '127.0.0.1')
  for (let i = 0; i < 5; i++) expect(() => claim('invalid', 'first')).toThrow()
  expect(() => claim(code, 'first')).toThrow()
  expect(claim(code, 'second').token).toBeTruthy()
  const next = remote.createCode()
  vi.advanceTimersByTime(29_999)
  expect(() => claim(next.code, 'first')).toThrow()
  vi.advanceTimersByTime(1)
  expect(() => claim('invalid', 'first')).toThrow()
  vi.advanceTimersByTime(59_999)
  expect(() => claim(next.code, 'first')).toThrow()
  vi.advanceTimersByTime(1)
  expect(claim(next.code, 'first').token).toBeTruthy()
})

test('claim stores only hash and verify finds device', () => {
  const { remote, store } = make()
  const { token, device } = remote.claim(remote.createCode().code, 'iPhone')
  expect(JSON.stringify(store.listDevices())).not.toContain(token)
  expect(remote.verify(token)).toBeUndefined()
  expect(remote.verify(token, 'key')?.id).toBe(device.id)
  expect(remote.verify('nope', 'key')).toBeUndefined()
  expect(remote.list().map((d) => d.name)).toEqual(['iPhone'])
})

test('revoked device is rejected and announced', () => {
  const { remote } = make()
  const revoked: string[] = []
  remote.on('revoked', (id: string) => revoked.push(id))
  const { token, device } = remote.claim(remote.createCode().code, 'iPhone')
  remote.revoke(device.id)
  expect(remote.verify(token, 'key')).toBeUndefined()
  expect(revoked).toEqual([device.id])
})

test('an unused ticket expires after 45 seconds', () => {
  const tickets = new WsTickets()
  const ticket = tickets.issue({ kind: 'local' })
  vi.setSystemTime(Date.now() + 45000)
  expect(tickets.take(new URL('https://test.invalid/?ticket=' + ticket))).toBeUndefined()
})
test('legacy registration binds on first proof and expires after 30 days without activity', () => {
  const { remote, store } = make()
  const { token } = remote.claim(remote.createCode().code, 'legacy')
  vi.setSystemTime(Date.now() + 30 * 86400000 - 1)
  expect(remote.verify(token, 'key')).toBeDefined()
  const reopened = new RemoteAccess(store)
  expect(reopened.verify(token)).toBeUndefined()
  expect(reopened.verify(token, 'other')).toBeUndefined()
  vi.setSystemTime(Date.now() + 30 * 86400000)
  expect(reopened.verify(token, 'key')).toBeUndefined()
  store.close()
})

test('an inactive legacy registration expires before binding and leaves other devices alone', () => {
  const { remote, store } = make()
  const stale = remote.claim(remote.createCode().code, 'stale')
  const active = remote.claim(remote.createCode().code, 'active')
  const revoked = vi.fn()
  remote.on('revoked', revoked)
  store.touchDevice(active.device.id, Date.now() + 86400000)
  vi.advanceTimersByTime(30 * 86400000)
  expect(remote.verify(stale.token, 'first')).toBeUndefined()
  expect(remote.verify(stale.token, 'second')).toBeUndefined()
  expect(revoked).toHaveBeenCalledExactlyOnceWith(stale.device.id)
  expect(remote.verify(active.token, 'first')?.id).toBe(active.device.id)
  expect(remote.verify(active.token, 'second')).toBeUndefined()
  store.close()
})

test('claim and revoke update local sockets without exposing the list to phones', () => {
  const { remote, store } = make()
  const local = vi.fn()
  const phone = vi.fn()
  const stopLocal = watchDevices(remote, false, local)
  const stopPhone = watchDevices(remote, true, phone)
  const { device } = remote.claim(remote.createCode().code, 'Phone')
  expect(local).toHaveBeenCalledWith({ v: 1, type: 'devices.changed', devices: remote.list() })
  expect(phone).toHaveBeenCalledWith({ v: 1, type: 'devices.changed', devices: [] })
  stopPhone()
  remote.revoke(device.id)
  expect(local).toHaveBeenLastCalledWith({ v: 1, type: 'devices.changed', devices: [] })
  expect(phone).toHaveBeenCalledOnce()
  stopLocal()
  expect(remote.listenerCount('changed')).toBe(0)
  store.close()
})

test('profiles survive restart and revocation removes execution access', () => {
  const { store } = make()
  store.saveDevice({ id: 'old', name: 'existing', tokenHash: 'old', createdAt: Date.now() })
  const remote = new RemoteAccess(store)
  const { device } = remote.claim(remote.createCode().code, 'new')
  expect(remote.canExecute('old', false)).toBe(true)
  expect(remote.canExecute(device.id, false)).toBe(false)
  remote.restrict('old', true)
  remote.restrict(device.id, false)
  const restarted = new RemoteAccess(store)
  expect(restarted.canExecute('old', false)).toBe(false)
  expect(restarted.canExecute(device.id, false)).toBe(true)
  restarted.revoke(device.id)
  expect(restarted.canExecute(device.id, true)).toBe(false)
  store.close()
})
