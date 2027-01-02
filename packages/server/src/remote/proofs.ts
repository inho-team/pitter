import { createHash } from 'node:crypto'
import { decode, verify } from 'hono/jwt'
import { z } from 'zod'

const coordinate = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const header = z.object({
  jwk: z.strictObject({ crv: z.literal('P-256'), kty: z.literal('EC'), x: coordinate, y: coordinate }),
})

/** A correctly signed proof. Anyone can make one with a fresh key, so the signature alone identifies nobody. */
export interface DeviceProof {
  jkt: string
  /** Records the proof and tells whether this is its first use. Call it only once the device is known. */
  use(): boolean
}

/** Shared by all listeners. Never surface verifier errors (they can include the raw proof). */
export class DeviceProofs {
  private readonly used = new Map<string, number>()
  async check(jwt: string, method: string, path: string, origins: string[]): Promise<DeviceProof | undefined> {
    try {
      if (jwt.length > 2048) return
      const { jwk } = header.parse(decode(jwt).header)
      const claims = await verify(jwt, jwk, { alg: 'ES256', typ: 'dpop+jwt', iat: false })
      const { jti, iat, htm, htu } = claims
      const now = Math.floor(Date.now() / 1000)
      if (
        typeof iat !== 'number' ||
        !Number.isSafeInteger(iat) ||
        Math.abs(iat - now) > 60 ||
        typeof jti !== 'string' ||
        !jti ||
        jti.length > 128 ||
        htm !== method ||
        !origins.some((base) => htu === base + path)
      )
        return
      // RFC 7638 orders the required public JWK members lexicographically.
      const { crv, kty, x, y } = jwk
      const jkt = createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url')
      return { jkt, use: () => this.use(jkt + ':' + jti) }
    } catch {
      return
    }
  }
  private use(key: string) {
    const now = Math.floor(Date.now() / 1000)
    for (const [id, until] of this.used) {
      if (until >= now) break
      this.used.delete(id)
    }
    if (this.used.has(key) || this.used.size >= 32768) return false
    this.used.set(key, now + 120)
    return true
  }
}
