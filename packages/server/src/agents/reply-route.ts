import { QuestionGone } from '@pitter/core-runtime/errors'
import { HandoffSourceReadOnly } from './handoff-history.js'
import { ClientMessage } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { toApiError } from '../shared/http.js'
import type { AgentRelay } from './agent-relay.js'

/** Mounted only behind paired-device authentication. Never accept a browser cookie alone. */
export function mountReplyRoute(app: Hono, agents: Pick<AgentRelay, 'respond'>, canExecute?: (c: Context) => boolean) {
  app.post('/api/v1/push/app/reply', async (c) => {
    if (!/^Bearer \S+$/.test(c.req.header('authorization') ?? ''))
      return c.json({ code: 'unauthorized', message: 'A device token is required.' }, 401)
    const a = ClientMessage.safeParse(await c.req.json().catch(() => null)).data
    if (!a || (a.type !== 'agent.approve' && a.type !== 'agent.answer'))
      return c.json({ code: 'bad_request', message: 'Expected a question or approval reply.' }, 400)
    try {
      if (canExecute) await agents.respond(a, true, () => canExecute(c))
      else await agents.respond(a, true)
      return c.json({ ok: true })
    } catch (e) {
      const { body, status } = toApiError(e instanceof HandoffSourceReadOnly ? new QuestionGone() : e)
      return c.json(body, body.code === 'request_gone' ? 409 : status)
    }
  })
}
