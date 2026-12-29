import { createHash, createSign, generateKeyPairSync } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { verifyPackage } from '../src/extensions/store.js'
import { makeEntry, type Profile } from '../src/extensions/model.js'
import { cookies } from '../src/extensions/cookies.js'

test('cookie access is limited to the requesting profile, declared hosts and permitted scheme', async () => {
  const get = vi.fn(async () => [
    { domain: 'example.test', name: 'key', value: 'fixture' },
    { domain: 'private.test', name: 'private', value: 'hidden' },
  ])
  const profile = { ses: { cookies: { get } } } as unknown as Profile
  const entry = makeEntry(
    'reader',
    '',
    {
      manifest_version: 3,
      name: 'Reader',
      version: '1',
      permissions: ['cookies'],
      host_permissions: ['https://example.test/*'],
    },
    'unpacked',
  )
  for (const details of [{ url: 'http://example.test/' }, { url: 'https://private.test/' }, { storeId: 'another' }])
    await expect(cookies(profile, entry, 'cookies.getAll', details)).rejects.toThrow('Permission denied')
  expect(get).not.toHaveBeenCalled()
  expect(await cookies(profile, entry, 'cookies.getAll', {})).toEqual([
    { domain: 'example.test', name: 'key', value: 'fixture', storeId: '0' },
  ])
  entry.info.permissions = []
  await expect(cookies(profile, entry, 'cookies.getAll', {})).rejects.toThrow('Permission denied')
})

function number(value: number): Buffer {
  return value < 128 ? Buffer.from([value]) : Buffer.concat([Buffer.from([(value & 127) | 128]), number(value >>> 7)])
}
const field = (id: number, data: Buffer) => Buffer.concat([number(8 * id + 2), number(data.length), data])
const little = (n: number) => {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(n)
  return bytes
}

test('a local signed package verifies only for its own ID and unchanged contents', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const key = publicKey.export({ type: 'spki', format: 'der' })
  const hash = createHash('sha256').update(key).digest().subarray(0, 16)
  const id = hash.toString('hex').replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)))
  const signed = field(1, hash)
  const payload = Buffer.from('fixture')
  const signature = createSign('SHA256')
    .update('CRX3 SignedData\0')
    .update(little(signed.length))
    .update(signed)
    .update(payload)
    .sign(privateKey)
  const publisher = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pub = publisher.publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(pub).digest('hex')
  const published = createSign('SHA256')
    .update('CRX3 SignedData\0')
    .update(little(signed.length))
    .update(signed)
    .update(payload)
    .sign(publisher.privateKey)
  const header = Buffer.concat([
    field(3, Buffer.concat([field(1, pub), field(2, published)])),
    field(3, Buffer.concat([field(1, key), field(2, signature)])),
    field(10000, signed),
  ])
  const bytes = Buffer.concat([Buffer.from('Cr24'), little(3), little(header.length), header, payload])
  expect(() => verifyPackage(bytes, id)).toThrow()
  expect(verifyPackage(bytes, id, pin).zip).toEqual(payload)
  expect(() => verifyPackage(bytes, 'a'.repeat(32), pin)).toThrow()
  bytes[bytes.length - 1] = 0
  expect(() => verifyPackage(bytes, id, pin)).toThrow()
})
