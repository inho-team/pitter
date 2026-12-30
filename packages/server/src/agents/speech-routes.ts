import { DictationChunk, DictationHandle, DictationStart, SpeechModelPick, type ApiError } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'

/** Voice input. Audio stays on the selected device unless a cloud model was chosen. Do not log audio or transcripts. */
export function mountSpeechRoutes(app: Hono, hosts: Pick<HostsService, 'speechFor'>): void {
  const path = (p: string) => `/api/v1/hosts/:id/speech${p}`
  const reply = async (c: Context, fn: () => Promise<object | void>) => {
    c.header('cache-control', 'no-store')
    try {
      return c.json((await fn()) ?? { ok: true })
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  type Speech = ReturnType<HostsService['speechFor']>
  const on = <T>(p: string, schema: z.ZodType<T>, fn: (s: Speech, q: T) => Promise<object | void>) =>
    app.post(path(p), async (c) => {
      const q = schema.safeParse(await c.req.json().catch(() => null))
      if (!q.success)
        return c.json(
          { code: 'bad_request', message: 'The voice request has the wrong shape.' } satisfies ApiError,
          400,
        )
      return reply(c, async () => fn(hosts.speechFor(c.req.param('id')!), q.data))
    })

  app.get(path(''), (c) =>
    reply(c, async () => {
      const { speech } = hosts.speechFor(c.req.param('id')!)
      return speech.setup()
    }),
  )
  on('/use', SpeechModelPick, ({ speech }, q) => speech.use(q.modelId))
  on('/download', SpeechModelPick, ({ speech }) => speech.download())
  on('/start', DictationStart, ({ speech }, q) => speech.start(q))
  on('/chunk', DictationChunk, ({ speech }, q) => speech.chunk(q))
  on('/finish', DictationHandle, ({ speech }, q) => speech.finish(q.id))
  on('/cancel', DictationHandle, ({ speech }, q) => speech.cancel(q.id))
}
