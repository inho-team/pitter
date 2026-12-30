import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Hono, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import * as z from 'zod'
import { mcp } from './mcp.js'
import type { AssistantService } from './service.js'

const skew = 300_000

export function mountAssistant(
  app: Hono,
  service: AssistantService,
  secret: string,
  ...afterVerification: MiddlewareHandler[]
) {
  const root = '/api/external-assistants/' + service.adapter.id
  const verify: MiddlewareHandler = async (c, next) => {
    c.header('Cache-Control', 'no-store')
    const stamp = c.req.header('x-pitter-timestamp') ?? ''
    const sig = c.req.header('x-pitter-signature') ?? ''
    if (!/^\d{13}$/.test(stamp) || Math.abs(Date.now() - Number(stamp)) > skew || !/^[a-f0-9]{64}$/.test(sig))
      return c.body(null, 401)
    const url = new URL(c.req.url)
    const raw = c.req.method === 'POST' ? new Uint8Array(await c.req.arrayBuffer()) : ''
    const expected = createHmac('sha256', secret)
      .update([stamp, c.req.method, url.pathname + url.search, ''].join('\n'))
      .update(raw)
      .digest()
    if (!timingSafeEqual(expected, Buffer.from(sig, 'hex'))) return c.body(null, 401)
    await next()
  }
  app.use(root + '/*', bodyLimit({ maxSize: 256 * 1024 }), verify, ...afterVerification)
  const cursor = z.int().nonnegative()
  app.get(root + '/events', (c) => {
    const parsed = cursor.safeParse(Number(c.req.query('cursor') ?? 0))
    if (!parsed.success) return c.body(null, 400)
    // The verified signature already binds the adapter path, query and timestamp.
    // Store only its digest so the replay ledger cannot authorize a read.
    const digest = createHash('sha256').update(c.req.header('x-pitter-signature')!).digest()
    const expires = Number(c.req.header('x-pitter-timestamp')) + skew
    const now = Date.now()
    if (expires < now) return c.body(null, 401)
    if (!service.store.claimRead(digest, expires, now)) return c.body(null, 409)
    return c.json(service.outbox.read(parsed.data))
  })
  app.post(root + '/:action', async (c) => {
    try {
      const body: unknown = JSON.parse(await c.req.text())
      switch (c.req.param('action')) {
        case 'tasks':
          return c.json(await service.start(body))
        case 'answers': {
          const result = await service.answer(body)
          return c.json(result, result.accepted ? 200 : 409)
        }
        case 'ack':
          service.outbox.ack(z.strictObject({ cursor }).parse(body).cursor)
          return c.body(null, 204)
        case 'mcp': {
          const result = await mcp(service, body)
          return result ? c.json(result) : c.body(null, 202)
        }
        default:
          return c.body(null, 404)
      }
    } catch {
      return c.body(null, 400)
    }
  })
}
