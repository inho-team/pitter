import { beforeEach, expect, test, vi } from 'vitest'
import { check, claim } from '../src/connection/api'

const native = vi.hoisted(() => ({
  prepareProofKey: vi.fn(() => 'public-id'),
  enclaveProofKey: vi.fn(() => ['x', 'y', 'nonce']),
  enclaveProofSign: vi.fn(() => 'signature'),
  proofKey: vi.fn(() => ['old-x', 'old-y', 'nonce']),
  proofSign: vi.fn(() => 'old-signature'),
}))
vi.mock('expo', () => ({ Platform: { OS: 'ios' }, requireNativeModule: () => native }))
vi.unmock('../src/connection/proof')

const target = { origin: 'https://unit.invalid', code: 'ABCD2345' }
const send = vi.fn(async () => Response.json({ kind: 'device', appApi: 1, token: 'new' }))
beforeEach(() => {
  vi.clearAllMocks()
})

test('pairing binds subsequent requests to the same key without changing existing tokens', async () => {
  const paired = await claim(send, target, 'phone')
  expect(paired.proofKey).toBe('public-id')
  await check(send, { origin: target.origin, token: 'old', deviceName: 'phone' })
  await check(send, paired)
  expect(native.prepareProofKey).toHaveBeenCalledTimes(1)
  expect(native.enclaveProofKey.mock.calls).toEqual([['public-id'], ['public-id']])
  expect(native.enclaveProofSign).toHaveBeenCalledTimes(2)
  expect(native.enclaveProofSign).toHaveBeenCalledWith('public-id', expect.any(String))
  expect(native.proofSign).toHaveBeenCalledTimes(1)
})

test('failed preparation and signing never send the pairing code or retry with the legacy key', async () => {
  native.prepareProofKey.mockImplementationOnce(() => {
    throw Error('unavailable')
  })
  await expect(claim(send, target, 'phone')).rejects.toThrow()
  native.enclaveProofSign.mockImplementationOnce(() => {
    throw Error('locked')
  })
  await expect(claim(send, target, 'phone')).rejects.toMatchObject({ reason: 'unreachable' })
  expect(send).not.toHaveBeenCalled()
  expect(native.proofKey).not.toHaveBeenCalled()
})

test('a lost key never triggers a new pairing or a revocation response', async () => {
  native.enclaveProofKey.mockImplementationOnce(() => {
    throw Error('missing')
  })
  await expect(
    check(send, { origin: target.origin, token: 'new', deviceName: 'phone', proofKey: 'lost' }),
  ).rejects.toMatchObject({ reason: 'unreachable' })
  expect(send).not.toHaveBeenCalled()
  expect(native.prepareProofKey).not.toHaveBeenCalled()
  expect(native.proofSign).not.toHaveBeenCalled()
})
