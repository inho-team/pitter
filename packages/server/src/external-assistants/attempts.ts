import type { HttpBindings } from '@hono/node-server'
import type { Context } from 'hono'

const WINDOW_MS = 60_000
const SOURCES = 4096

/** Counts attempts per sender for a minute at a time. */
export class Attempts {
  private readonly seen = new Map<string, { count: number; until: number }>()

  constructor(private readonly max: number) {}

  /** Counts one attempt. False once this sender has used up its share. */
  allow(source: string): boolean {
    const now = Date.now()
    for (const [key, item] of this.seen) if (item.until <= now) this.seen.delete(key)
    const key = this.seen.size >= SOURCES && !this.seen.has(source) ? 'overflow' : source
    const item = this.seen.get(key) ?? { count: 0, until: now + WINDOW_MS }
    this.seen.set(key, item)
    return ++item.count <= this.max
  }
}

/** Who sent it. Tailscale replaces this header, and only it and programs on this computer reach the listener. */
export const senderOf = (c: Context): string =>
  c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim().slice(0, 64) ||
  (c.env as Partial<HttpBindings> | undefined)?.incoming?.socket?.remoteAddress ||
  'local'
