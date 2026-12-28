import { afterEach, expect, test, vi } from 'vitest'
import { API_VERSION } from '@pitter/protocol'
import { claimGroup, pairNewPhone } from '../src/connection/group-pair'
const vault = vi.hoisted(() => ({ save: vi.fn() }))
vi.mock('../src/connection/device-vault', () => ({ deviceVault: vault }))
const who = { kind: 'device', appApi: API_VERSION }
const target = { origin: 'https://one.invalid', code: 'ABCD2345' }
const second = { origin: 'https://two.invalid', code: 'CDEF6789' }
const group = { ...target, group: [second] }
const first = { origin: target.origin, deviceName: 'phone', token: 'one' }
const other = { ...first, origin: second.origin, token: 'two' }
afterEach(() => {
  vi.unstubAllGlobals()
  vault.save.mockReset()
})
test('one scan saves separate credentials and skips existing registrations', async () => {
  const request = vi
    .fn()
    .mockImplementation(async (url: string) =>
      Response.json({ ...who, token: url.startsWith(target.origin) ? 'one' : 'two' }),
    )
  vi.stubGlobal('fetch', request)
  await pairNewPhone(group, 'phone')
  expect(vault.save).toHaveBeenCalledWith({ ...first, alternates: [other] })
  expect(await claimGroup(group, 'phone', [first])).toEqual([other])
  expect(request).toHaveBeenCalledTimes(3)
})
test('a failed registration rolls back the newly added phone only', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...who, token: 'one' }))
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce(Response.json({}))
  vi.stubGlobal('fetch', request)
  await expect(pairNewPhone(group, 'phone')).rejects.toThrow()
  expect(request).toHaveBeenLastCalledWith(
    target.origin + '/api/v1/pair',
    expect.objectContaining({ method: 'DELETE' }),
  )
  expect(vault.save).not.toHaveBeenCalled()
})
