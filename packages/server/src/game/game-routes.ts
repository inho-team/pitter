import { Hono, type MiddlewareHandler } from 'hono'
import { sameToken } from '../shared/http.js'
import { bodyLimit } from 'hono/body-limit'
import type { GameService } from './service.js'

/** Mount only under the authenticated local CLI. No default app registration. */
export function mountGameRoutes(
  cli: Hono,
  service: Pick<GameService, 'run'> | ((signal: AbortSignal) => GameService | Promise<GameService>),
  localOnly: MiddlewareHandler,
) {
  cli.post('/game', localOnly, bodyLimit({ maxSize: 8192 }), async (c) => {
    try {
      const runner = typeof service === 'function' ? await service(c.req.raw.signal) : service
      const result = await runner.run(await c.req.json())
      if (!result)
        return c.json({ code: 'forbidden', message: 'Unity operation declined. Do not retry without permission.' }, 403)
      return c.json(result)
    } catch {
      return c.json(
        { code: 'bad_request', message: 'Check the selected project, Unity editor and bridge in Game Studio.' },
        400,
      )
    }
  })
}

/** Only the desktop loopback app receives this router and its local CLI token. */
export function localGameCli(service: Pick<GameService, 'run'> | undefined, token: string) {
  const cli = new Hono()
  if (!service) return cli
  mountGameRoutes(cli, service, async (c, next) => {
    const header = c.req.header('authorization')
    if (!header?.startsWith('Bearer ') || !sameToken(header.slice(7), token))
      return c.json({ code: 'unauthorized', message: 'Local CLI access required.' }, 401)
    await next()
  })
  return cli
}
