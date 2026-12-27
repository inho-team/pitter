import { createHash } from 'node:crypto'
import { decode, verify } from 'hono/jwt'
import { z } from 'zod'

const coordinate = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const header = z.object({
  jwk: z.strictObject({ crv: z.literal('P-256'), kty: z.literal('EC'), x: coordinate, y: coordinate }),
})

/** Shared by all listeners. Never surface verifier errors (they can include the raw proof). */
export class DeviceProofs {
  private readonly used = new Map<string, number>()
  async check(jwt: string, method: string, path: string, origins: string[]) {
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
      const key = jkt + ':' + jti
      for (const [id, until] of this.used) {
        if (until >= now) break
        this.used.delete(id)
      }
      if (this.used.has(key) || this.used.size >= 32768) return
      this.used.set(key, now + 120)
      return jkt
    } catch {
      return
    }
  }
}
