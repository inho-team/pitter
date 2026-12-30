import { generateKeyPairSync, sign } from 'node:crypto'
import { expect, test } from 'vitest'
import { verifyUpdateSignature } from '../src/install/update-signature.js'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const data = Buffer.from([0, 1, 2, 255])
const signature = sign(null, data, privateKey)

test('accepts the exact update bytes signed by the trusted key', () => {
  expect(verifyUpdateSignature(data, signature, publicKey)).toBe(true)
})

test('rejects missing, empty and truncated signatures', () => {
  for (const value of [undefined, null, Buffer.alloc(0), signature.subarray(1)]) {
    expect(verifyUpdateSignature(data, value, publicKey)).toBe(false)
  }
})

test('rejects changed update bytes or a changed signature', () => {
  const changed = Buffer.from(signature)
  changed[0] = changed.readUInt8(0) ^ 1
  expect(verifyUpdateSignature(Buffer.from([0, 1, 3, 255]), signature, publicKey)).toBe(false)
  expect(verifyUpdateSignature(data, changed, publicKey)).toBe(false)
})

test('rejects an update signed by another Ed25519 key', () => {
  const other = generateKeyPairSync('ed25519')
  expect(verifyUpdateSignature(data, sign(null, data, other.privateKey), publicKey)).toBe(false)
})

test('requires a trusted Ed25519 public key', () => {
  const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  expect(verifyUpdateSignature(data, signature, undefined)).toBe(false)
  expect(verifyUpdateSignature(data, signature, privateKey)).toBe(false)
  expect(verifyUpdateSignature(data, sign(null, data, other.privateKey), other.publicKey)).toBe(false)
})
