import type { KeyObject } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { applyUpdate } from './update.js'
import { verifyUpdateSignature } from './update-signature.js'

/** Supply the key independently at startup. Without it, remote updates are disabled. */
export type RemoteInstall = { root: string; app: string; build?: number; trustedUpdateKey?: KeyObject }

export function applyRemoteUpdate(install: RemoteInstall, data: Buffer, headers: IncomingHttpHeaders) {
  const encoded = headers['x-krill-signature']
  // Require a single canonical base64 encoding of the 64-byte Ed25519 signature.
  if (typeof encoded !== 'string' || encoded.length !== 88) return 400
  const signature = Buffer.from(encoded, 'base64')
  if (signature.toString('base64') !== encoded || !verifyUpdateSignature(data, signature, install.trustedUpdateKey))
    return 400
  return applyUpdate(install.root, install, data, String(headers['x-krill-sha256']))
}
