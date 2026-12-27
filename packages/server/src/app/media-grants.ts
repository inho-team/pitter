import { randomBytes } from 'node:crypto'
import type { Context, Hono } from 'hono'

/** Native players make independent Range requests with the same headers. Limit
 * this credential to reads of the exact worktree file authorized by a signed POST. */
export class MediaGrants {
  private readonly grants = new Map<string, { device: string; file: string; until: number }>()

  mount(app: Hono, deviceOf: (c: Context) => string) {
    app.post('/api/v1/hosts/:id/files/raw', (c) => {
      const now = Date.now()
      for (const [key, g] of this.grants) if (g.until <= now) this.grants.delete(key)
      if (this.grants.size >= 512) return c.json({ code: 'busy', message: 'Too many active previews.' }, 429)
      const grant = randomBytes(32).toString('base64url')
      this.grants.set(grant, { device: deviceOf(c), file: c.req.url, until: now + 10 * 60_000 })
      c.header('cache-control', 'no-store')
      return c.json({ grant })
    })
  }

  allows(c: Context) {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return false
    const key = c.req.header('authorization')?.match(/^Media ([\w-]+)$/)?.[1]
    const g = key ? this.grants.get(key) : undefined
    return !!g && g.until > Date.now() && g.file === c.req.url
  }

  revoke(id: string) {
    for (const [key, g] of this.grants) if (g.device === id) this.grants.delete(key)
  }
}
