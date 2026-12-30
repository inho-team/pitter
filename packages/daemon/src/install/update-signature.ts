import { verify, type KeyObject } from 'node:crypto'

export function isUpdateKey(key: KeyObject | null | undefined): key is KeyObject {
  return key?.type === 'public' && key.asymmetricKeyType === 'ed25519'
}

/** Verify the exact update bytes with a public key trusted independently of the update. */
export function verifyUpdateSignature(
  data: Uint8Array,
  signature: Uint8Array | null | undefined,
  trustedKey: KeyObject | null | undefined,
): boolean {
  if (!isUpdateKey(trustedKey)) return false
  if (signature?.byteLength !== 64) return false
  return verify(null, data, trustedKey, signature)
}
