import { KibitzerRequest } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { Approvals } from '../shared/approvals.js'
import { models, type Kibitzer } from './service.js'

/** Mounted only behind the local command token. The command itself cannot grant consent. */
export function mountKibitzer(app: Hono, service: Kibitzer, approvals?: Pick<Approvals, 'wait'>) {
  app.post('/kibitzer', async (c) => {
    const parsed = KibitzerRequest.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ code: 'bad_request', message: 'Invalid Kibitzer request.' }, 400)
    const q = parsed.data
    if (q.op !== 'show' && q.op !== 'list' && q.op !== 'status') {
      const signal = c.req.raw.signal
      const decision = await approvals?.wait({
        operation: 'kibitzer.' + q.op,
        summary: 'Kibitzer: ' + q.op,
        target: q.op === 'remove' ? q.id : 'target' in q ? q.target : 'Local task reminders',
        impact:
          (q.op === 'enable'
            ? `This can incur charges. Matching local task excerpts, the latest message and lessons go to ${models[q.engine]}. Reminders are posted in working chats. The daily token budget is estimated. `
            : '') + JSON.stringify(q),
        inspect: () => service.change(q.op === 'remove' ? { op: 'show', id: q.id } : { op: 'status' }),
        signal,
      })
      if (decision !== 'approved' || signal.aborted)
        return c.json({ code: 'forbidden', message: 'Approval required.' }, 403)
    }
    return c.json({ result: service.change(q) })
  })
}
