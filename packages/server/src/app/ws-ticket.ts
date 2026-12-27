import { randomBytes } from 'node:crypto'
import type { Context, Hono } from 'hono'
import type { WsIdentity } from './ws-options.js'

/** Listener-local. A successful HTTP exchange authorizes just one upgrade. */
export class WsTickets {
  private readonly live = new Map<string, { who: WsIdentity; until: number }>()

  mount(app: Hono, identity: (c: Context) => WsIdentity) {
    app.post('/api/v1/ws-ticket', (c) => {
      c.header('cache-control', 'no-store')
      const ticket = this.issue(identity(c))
      if (!ticket) return c.json({ code: 'busy', message: 'Too many pending connections.' }, 429)
      return c.json({ ticket })
    })
  }

  issue(who: WsIdentity) {
    const now = Date.now()
    for (const [key, value] of this.live) {
      if (value.until > now) break
      this.live.delete(key)
    }
    if (this.live.size >= 4096) return
    const ticket = randomBytes(32).toString('base64url')
    this.live.set(ticket, { who, until: now + 45000 })
    return ticket
  }

  take(url: URL) {
    const q = url.searchParams
    if (q.has('token') || q.getAll('ticket').length !== 1) return
    const ticket = q.get('ticket')!
    const value = this.live.get(ticket)
    this.live.delete(ticket)
    if (value && value.until > Date.now()) return value.who
  }
  revoke(id: string) {
    for (const [key, { who }] of this.live) if (who.kind === 'device' && who.id === id) this.live.delete(key)
  }
}
