import { mountTimeline } from './timeline-routes.js'
import {
  CliComputerAct,
  CliComputerLook,
  CliComputerTarget,
  CliComputerUse,
  CliComputerWait,
  ComputerPolicyChange,
  ComputerAnswer,
  ComputerStop,
  type ApiError,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import * as z from 'zod'
import { en } from 'zod/locales'
import type { CliCaller } from '../callers/cli-caller.js'
import { LookupError } from '../shared/errors.js'
import type { ComputerControl } from './computer-control.js'
import { ComputerRefused, type ComputerLinks } from './computer-links.js'
import { toApiError } from '../shared/http.js'

const bad = (c: Context, message: string) => c.json({ code: 'bad_request', message } satisfies ApiError, 400)

/** Routes that `pitter computer` calls. Attached to the app that checks the command token and converts LookupError. */
export function mountComputerCliRoutes(cli: Hono, computer: ComputerControl): void {
  const error = en().localeError
  const on = <T>(
    path: string,
    schema: z.ZodType<T>,
    fn: (q: T, caller: CliCaller, signal: AbortSignal) => Promise<object>,
  ) =>
    cli.post(`/computer/${path}`, async (c) => {
      const q = schema.safeParse(await c.req.json().catch(() => null), { error })
      if (!q.success)
        return bad(c, q.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; '))
      return c.json(await fn(q.data, c.get('caller' as never) as CliCaller, c.req.raw.signal))
    })
  on('request', z.object({ action: z.enum(['stop', 'resume']) }).strict(), (q, by) => computer.request(q.action, by))
  on('status', CliComputerTarget.omit({ app: true }).partial(), (q, by) => computer.status(q, by))
  on('apps', CliComputerTarget.omit({ app: true }), (q, by) => computer.apps(q, by))
  on('use', CliComputerUse, (q, by, signal) => computer.use(q, by, signal))
  on('handover', CliComputerTarget.extend({ reason: z.string().trim().min(1).max(500) }), (q, by) =>
    computer.handover(q, by),
  )
  on('open', CliComputerTarget, (q, by) => computer.open(q, by))
  on('windows', CliComputerTarget, (q, by) => computer.windows(q, by))
  on('read', CliComputerLook, (q, by) => computer.read(q, by))
  on('wait', CliComputerWait, (q, by, signal) => computer.wait(q, by, signal))
  on('act', CliComputerAct, async (q, by, signal) => {
    if (by.external) throw new LookupError(403, 'Approval required.')
    return computer.act(q, by, signal)
  })
}

const reply = async (c: Context, fn: () => object | void | Promise<object | void>) => {
  try {
    return c.json((await fn()) ?? { ok: true })
  } catch (e) {
    if (e instanceof LookupError && e.status === 404)
      return c.json({ code: 'not_found', message: e.message } satisfies ApiError, 404)
    if (e instanceof LookupError && e.status === 403)
      return c.json({ code: 'forbidden', message: e.message } satisfies ApiError, 403)
    if (e instanceof ComputerRefused) return c.json({ code: e.code, message: e.message } satisfies ApiError, 400)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }
}

/** Screen API: answer a card, stop, turn a refusal into a permission. Phones have it too. The changed list goes over WebSocket. */
export function mountComputerRoutes(app: Hono, computer: ComputerControl): void {
  mountTimeline(app, computer.timeline)
  app.post('/api/v1/computer/asks/:id/answer', async (c) => {
    const q = ComputerAnswer.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return bad(c, 'An answer is required.')
    return reply(c, () => computer.answer(c.req.param('id'), q.data.allow))
  })
  app.post('/api/v1/computer/uses/:id/permit', (c) => reply(c, () => computer.permit(c.req.param('id'))))
  app.post('/api/v1/computer/pause', (c) => reply(c, () => computer.pause()))
  app.post('/api/v1/computer/resume', (c) => reply(c, () => computer.resume()))
  app.post('/api/v1/computer/stop', async (c) => {
    const q = ComputerStop.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return bad(c, 'The chat to stop is required.')
    return reply(c, () => computer.stop(q.data))
  })
}

/** A device's app control settings are registered only in the admin API. */
export function mountComputerSettingRoutes(
  app: Hono,
  links: ComputerLinks,
  computer: ComputerControl,
  local: boolean,
): void {
  const path = '/api/v1/hosts/:id/computer'
  const policy = '/api/v1/hosts/:id/computer/policies'
  app.get(policy, (c) => reply(c, () => links.policyList(c.req.param('id'))))
  app.post(policy, async (c) => {
    const parsed = ComputerPolicyChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return bad(c, 'Check the app rule and try again.')
    const host = c.req.param('id')
    const input = parsed.data
    return reply(c, () => {
      const askId = 'askId' in input ? input.askId : undefined
      if (askId) {
        computer.sweep()
        const ask = computer.snapshot().asks.find((a) => a.id === askId)
        if (!ask || ask.kind !== 'use' || ask.hostId !== host || ask.app.id.toLowerCase() !== input.appId.toLowerCase())
          throw new LookupError(404, 'This request has already ended.')
      }
      links.updatePolicy(host, input, local ? 'local admin' : 'remote admin')
      if (askId) computer.answer(askId, input.mode !== 'deny')
    })
  })
  app.get(path, (c) => reply(c, () => links.status(c.req.param('id'))))
  app.post(path, async (c) => {
    if (!local)
      return c.json(
        { code: 'forbidden', message: 'Turn on app control in Pitter settings on that computer.' } satisfies ApiError,
        403,
      )
    const q = z.strictObject({}).safeParse(await c.req.json().catch(() => null))
    if (!q.success) return bad(c, 'Choose this computer in Pitter settings.')
    return reply(c, () => links.enable(c.req.param('id')))
  })
  app.delete(path, (c) => reply(c, () => links.disable(c.req.param('id'))))
}
