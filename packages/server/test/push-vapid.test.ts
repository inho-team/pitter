import { createECDH } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { PushService, type PushOptions } from '../src/remote/push.js'
import { generateVapidKeys, vapidAuth } from '../src/remote/web-push.js'

vi.mock('@pitter/protocol', () => ({ alertTarget: () => ({}) }))
vi.mock('../src/remote/native-push.js', () => ({ NativePush: class {} }))
vi.mock('../src/remote/push-content.js', () => ({ pushJson: () => '{}' }))
vi.mock('../src/remote/web-push.js', () => ({
  generateVapidKeys: vi.fn(),
  encryptPayload: () => Buffer.alloc(1),
  vapidAuth: vi.fn(() => 'mock'),
}))

const d = Buffer.alloc(32, 7)
const curve = createECDH('prime256v1')
curve.setPrivateKey(d)
const publicKey = curve.getPublicKey().toString('base64url')
const legacy = { publicKey, privateKey: d.toString('base64url') }
const blob = Buffer.from([255, 0, 42])
const sealed = { publicKey, sealed: blob.toString('base64') }

function fixture(initial?: unknown) {
  vi.mocked(generateVapidKeys).mockClear().mockReturnValue(legacy)
  let saved = initial
  const write = vi.fn((key: string, value: unknown) => {
    expect(key).toBe('push.vapid')
    saved = value
  })
  const store: PushOptions['store'] = {
    getSetting: <T>(key: string, fallback: T) => {
      expect(key).toBe('push.vapid')
      return saved === undefined ? fallback : (saved as T)
    },
    setSetting: write,
    pushSubscriptions: { list: () => [], save: vi.fn(), delete: vi.fn() },
  }
  const box = { seal: vi.fn(async (_text: string) => blob), open: vi.fn(async (_data: Buffer) => legacy.privateKey) }
  const log = vi.fn()
  const fetch = vi.fn(async () => new Response(null, { status: 201 }))
  const start = (withBox = true) => new PushService({ store, keyDir: '', log, fetch, ...(withBox ? { box } : {}) })
  return { start, box, write, log, fetch, saved: () => saved }
}

test.each([undefined, legacy])('seals new and legacy keys once and signs after restart (%#)', async (initial) => {
  const t = fixture(initial)
  const first = t.start()
  await first.ready
  expect(t.saved()).toEqual(sealed)
  expect(t.box.seal).toHaveBeenCalledWith(legacy.privateKey)
  expect(generateVapidKeys).toHaveBeenCalledTimes(initial ? 0 : 1)
  const again = t.start()
  expect(again.status('phone')).toEqual({ publicKey, subscribed: false })
  again.subscribe('phone', { endpoint: 'https://push.test/a', lang: 'en', keys: { auth: 'a', p256dh: 'b' } })
  await again.send({ kind: 'test', tag: 'test' })
  expect(t.box.open).toHaveBeenCalledWith(blob)
  expect(vapidAuth).toHaveBeenLastCalledWith('https://push.test/a', legacy, expect.any(String), expect.any(Number))
  expect(t.fetch).toHaveBeenCalledOnce()
  expect(t.write).toHaveBeenCalledOnce()
})

test.each(['seal', 'open', 'mismatch', 'write'] as const)('preserves the legacy record on %s failure', async (step) => {
  const t = fixture({ ...legacy })
  const fail = () => {
    throw Error(legacy.privateKey)
  }
  if (step === 'seal') t.box.seal.mockImplementationOnce(fail)
  if (step === 'open') t.box.open.mockImplementationOnce(fail)
  if (step === 'mismatch') t.box.open.mockResolvedValueOnce('unexpected')
  if (step === 'write') t.write.mockImplementationOnce(fail)
  const push = t.start()
  await push.ready
  expect(push.publicKey()).toBe(publicKey)
  expect(t.saved()).toEqual(legacy)
  if (step !== 'write') expect(t.write).not.toHaveBeenCalled()
  expect(generateVapidKeys).not.toHaveBeenCalled()
  expect(JSON.stringify(t.log.mock.calls)).not.toContain(legacy.privateKey)
})

test('never falls back to writing a newly generated private key in plaintext', async () => {
  const t = fixture()
  t.box.seal.mockRejectedValueOnce(Error('locked'))
  await t.start().ready
  expect(t.write).not.toHaveBeenCalled()
})

test('does not persist unprotected keys or change an existing record without a box', async () => {
  for (const initial of [undefined, legacy, sealed]) {
    const t = fixture(initial)
    const push = t.start(false)
    await push.ready
    expect(t.start(false).publicKey()).toBe(push.publicKey())
    expect(generateVapidKeys).toHaveBeenCalledTimes(initial ? 0 : 1)
    expect(t.write).not.toHaveBeenCalled()
  }
})

test.each(['locked', 'wrong key', 'malformed'] as const)('preserves inaccessible sealed keys (%s)', async (reason) => {
  const initial = reason === 'malformed' ? { ...sealed, sealed: '!' } : sealed
  const t = fixture(initial)
  if (reason === 'locked') t.box.open.mockRejectedValueOnce(Error(legacy.privateKey))
  if (reason === 'wrong key') t.box.open.mockResolvedValueOnce(Buffer.alloc(32, 8).toString('base64url'))
  const push = t.start()
  push.subscribe('phone', { endpoint: 'https://push.test/a', lang: 'en', keys: { auth: 'a', p256dh: 'b' } })
  await push.send({ kind: 'test', tag: 'test' })
  expect(await push.testWeb('phone')).toMatchObject({ kind: 'failed' })
  expect(push.publicKey()).toBe(publicKey)
  expect(t.fetch).not.toHaveBeenCalled()
  expect(t.write).not.toHaveBeenCalled()
  expect(generateVapidKeys).not.toHaveBeenCalled()
  expect(JSON.stringify(t.log.mock.calls)).not.toContain(legacy.privateKey)
})

test('does not overwrite a concurrent replacement while sealing', async () => {
  const t = fixture(legacy)
  const pending = t.start().ready
  t.write('push.vapid', sealed)
  await pending
  expect(t.write).toHaveBeenCalledOnce()
  expect(t.saved()).toEqual(sealed)
})

test('reseals only a verified replacement and preserves the record when migration fails', async () => {
  const t = fixture(sealed)
  const push = t.start()
  await push.ready
  await push.reseal(async () => undefined)
  await expect(push.reseal(async () => Promise.reject(Error('locked')))).rejects.toThrow()
  t.box.open.mockResolvedValueOnce('wrong')
  await expect(push.reseal(async () => Buffer.from('bad'))).rejects.toThrow()
  expect(t.write).not.toHaveBeenCalled()
  const next = Buffer.from('new')
  const change = vi.fn(async () => next)
  await push.reseal(change)
  expect(change).toHaveBeenCalledWith(blob)
  expect(t.saved()).toEqual({ publicKey, sealed: next.toString('base64') })
})

test('does not replace a damaged legacy key or generate a new identity', async () => {
  const t = fixture({ publicKey, privateKey: 'invalid' })
  await t.start().ready
  expect(t.box.seal).not.toHaveBeenCalled()
  expect(t.write).not.toHaveBeenCalled()
  expect(generateVapidKeys).not.toHaveBeenCalled()
})

test('a newer sealed record wins during resealing', async () => {
  const t = fixture(sealed)
  const push = t.start()
  const newer = { publicKey, sealed: Buffer.from('newer').toString('base64') }
  await push.reseal(async () => {
    t.write('push.vapid', newer)
    return Buffer.from('stale')
  })
  expect(t.saved()).toEqual(newer)
  expect(t.write).toHaveBeenCalledOnce()
})
