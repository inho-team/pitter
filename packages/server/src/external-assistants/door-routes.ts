import type { ApiError } from '@pitter/protocol'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import * as z from 'zod'
import { ActionRefused, AnswerQuestion, GetTask, StartTask, type AssistantActions } from './actions.js'
import { Attempts, senderOf } from './attempts.js'
import type { ConnectedAssistants } from './connected.js'
import { connectionMcp } from './mcp.js'
import { mountOAuth } from './oauth-routes.js'

const MAX_BODY = 64 * 1024
const WRONG_PER_MINUTE = 20

export type DoorDeps = {
  connected: ConnectedAssistants
  /** The public address, without a slash at the end. */
  address(): string
  log(line: string): void
}

const refuse = (
  c: Context,
  status: 400 | 401 | 404 | 405 | 409 | 413 | 429 | 500,
  code: ApiError['code'],
  message: string,
) => c.json({ code, message } satisfies ApiError, status)

/** Everything that can be reached from the internet. */
export function doorApp({ connected, address, log }: DoorDeps): Hono {
  const app = new Hono()
  const wrong = new Attempts(WRONG_PER_MINUTE)
  const resource = () => `${address()}/mcp`

  const signedIn = createMiddleware<{ Variables: { actions: AssistantActions } }>(async (c, next) => {
    const secret = /^Bearer (\S{1,200})$/i.exec(c.req.header('authorization') ?? '')?.[1]
    const actions = secret && connected.signIn(secret, resource())
    if (actions) {
      c.set('actions', actions)
      return next()
    }
    // A right credential always passes, so a stranger behind the same address cannot lock an assistant out.
    if (!wrong.allow(senderOf(c))) {
      c.header('Retry-After', '60')
      return refuse(c, 429, 'limit_reached', 'Too many attempts. Wait a minute.')
    }
    const metadata = `resource_metadata="${address()}/.well-known/oauth-protected-resource/mcp"`
    c.header('WWW-Authenticate', `Bearer ${secret ? 'error="invalid_token", ' : ''}${metadata}`)
    return refuse(c, 401, 'unauthorized', 'This key or token does not work. Connect again from Pitter settings.')
  })
  const json = async (c: Context): Promise<unknown> => {
    try {
      return JSON.parse(await c.req.text())
    } catch (e) {
      if (e instanceof SyntaxError) throw new BadBody('The body must be JSON.')
      throw e
    }
  }

  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
    c.header('X-Content-Type-Options', 'nosniff')
  })
  app.use(
    '*',
    bodyLimit({ maxSize: MAX_BODY, onError: (c) => refuse(c, 413, 'bad_request', 'The body is too large.') }),
  )

  app.post('/mcp', signedIn, async (c) => {
    const reply = await connected.track(connectionMcp(c.get('actions'), await json(c)))
    return reply ? c.json(reply) : c.body(null, 202)
  })
  // MCP clients ask for a stream first and go on without one after this answer.
  app.all('/mcp', (c) => {
    c.header('Allow', 'POST')
    return refuse(c, 405, 'bad_request', 'Use POST.')
  })
  app.post('/v1/tasks', signedIn, async (c) =>
    c.json(await connected.track(c.get('actions').start(StartTask.parse(await json(c))))),
  )
  app.get('/v1/tasks', signedIn, (c) => c.json(c.get('actions').list()))
  app.get('/v1/tasks/:id', signedIn, (c) =>
    c.json(c.get('actions').get(GetTask.parse({ task_id: c.req.param('id') }).task_id)),
  )
  app.post('/v1/tasks/:id/answer', signedIn, async (c) => {
    const body = AnswerQuestion.omit({ task_id: true }).parse(await json(c))
    const { task_id } = GetTask.parse({ task_id: c.req.param('id') })
    return c.json(await connected.track(c.get('actions').answer({ ...body, task_id })))
  })

  mountOAuth(app, { oauth: connected.oauth, address, resource })

  app.notFound((c) => refuse(c, 404, 'not_found', 'Unknown path.'))
  app.onError((e, c) => {
    if (e instanceof z.ZodError) return refuse(c, 400, 'bad_request', z.prettifyError(e))
    if (e instanceof BadBody) return refuse(c, 400, 'bad_request', e.message)
    if (e instanceof ActionRefused)
      return refuse(
        c,
        e.reason === 'not_found' ? 404 : 409,
        e.reason === 'not_found' ? 'not_found' : 'conflict',
        e.message,
      )
    log(`assistant request failed: ${e.name}`)
    return refuse(c, 500, 'internal', 'Pitter could not do this. Try again.')
  })
  return app
}

class BadBody extends Error {}
