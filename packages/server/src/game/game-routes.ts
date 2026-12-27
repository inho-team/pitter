import type { Hono, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { GameService } from './service.js'

/** Mount only under the authenticated local CLI. No default app registration. */
export function mountGameRoutes(
  cli: Hono,
  service: GameService | ((signal: AbortSignal) => GameService),
  localOnly: MiddlewareHandler,
) {
  cli.post('/game', localOnly, bodyLimit({ maxSize: 8192 }), async (c) => {
    try {
      const runner = typeof service === 'function' ? service(c.req.raw.signal) : service
      const result = await runner.run(await c.req.json())
      if (!result) return c.json({ code: 'waiting_approval', message: 'Confirm the local game operation.' }, 403)
      return c.json(result)
    } catch {
      return c.json({ code: 'bad_request', message: 'Local game operation failed.' }, 400)
    }
  })
}
