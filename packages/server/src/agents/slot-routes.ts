import type { Context, Hono } from 'hono'
import * as z from 'zod'
import type { HostsService } from '../hosts/hosts-service.js'
import type { Approvals } from '../shared/approvals.js'

const action = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('configure'), limit: z.union([z.literal('auto'), z.number().int().min(0).max(64)]) }),
  z.strictObject({
    op: z.literal('external'),
    agent: z.enum(['claude', 'codex', 'antigravity']),
    enabled: z.boolean(),
  }),
  z.strictObject({ op: z.literal('urgent'), id: z.uuid() }),
  z.strictObject({ op: z.literal('cancel'), id: z.uuid() }),
])
function local(hosts: HostsService) {
  const id = hosts.summaries().find((h) => hosts.localProjects(h.id))?.id
  const slots = hosts.localSessions?.slots
  return id && slots ? { id, slots } : undefined
}

export function mountSlots(app: Hono, hosts: HostsService, canExecute?: (c: Context) => boolean) {
  app.get('/api/v1/ai-slots', (c) => {
    c.header('Cache-Control', 'no-store')
    const host = local(hosts)
    if (!host) return c.notFound()
    return c.json(host.slots.status(host.id))
  })
  app.post('/api/v1/ai-slots', async (c) => {
    c.header('Cache-Control', 'no-store')
    const host = local(hosts)
    if (!host) return c.notFound()
    const q = action.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return c.json({ code: 'bad_request' }, 400)
    if (canExecute && !canExecute(c)) return c.json({ code: 'locked' }, 403)
    if (canExecute && (q.data.op === 'configure' || q.data.op === 'external')) return c.json({ code: 'forbidden' }, 403)
    if (!host.slots.change(host.id, q.data)) return c.json({ code: 'conflict' }, 409)
    return c.json(host.slots.status(host.id))
  })
}

export function mountSlotCli(app: Hono, hosts: HostsService, approvals?: Pick<Approvals, 'wait'>) {
  app.post('/slots', async (c) => {
    c.header('Cache-Control', 'no-store')
    const host = local(hosts)
    if (!host) return c.notFound()
    const q = z
      .union([
        z.strictObject({ op: z.enum(['status', 'queue']) }),
        z.strictObject({ op: z.literal('cancel'), id: z.uuid() }),
      ])
      .safeParse(await c.req.json().catch(() => null))
    if (!q.success) return c.json({ code: 'bad_request', message: 'Check the slot request.' }, 400)
    if (q.data.op === 'cancel') {
      const { id } = q.data
      const row = host.slots.status(host.id).queue.find((r) => r.id === id)
      if (!row) return c.json({ code: 'conflict', message: 'This request is no longer queued.' }, 409)
      const signal = c.req.raw.signal
      const answer = await approvals?.wait({
        operation: 'slot.cancel',
        summary: 'Cancel a queued AI request',
        target: row.sessionId,
        impact: 'The queued request will not run.',
        inspect: () => row,
        signal,
      })
      if (answer !== 'approved' || signal.aborted)
        return c.json({ code: 'forbidden', message: 'Approval required.' }, 403)
      if (!host.slots.change(host.id, q.data))
        return c.json({ code: 'conflict', message: 'This request is no longer queued.' }, 409)
    }
    const status = host.slots.status(host.id)
    return c.json({ result: q.data.op === 'queue' ? { hostId: host.id, queue: status.queue } : status })
  })
}
