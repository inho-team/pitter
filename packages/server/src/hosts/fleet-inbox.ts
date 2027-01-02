import type { Hono } from 'hono'
import * as z from 'zod'
import type { BotInbox, WaitReason } from '../storage/bot-inbox.js'
import type { Address, Event, Message, Scope } from '../storage/bot-messages.js'

export type FleetInbox = {
  inbox: Pick<BotInbox, 'status' | 'inspect'>
  allowed: Scope
  reason(project: string, recipient: Address): WaitReason | undefined
  now?: () => number
}

const name = z
  .string()
  .min(1)
  .refine((s) => s.trim().length > 0)
const target = z.strictObject({ project: name, recipient: z.strictObject({ hostId: name, sessionId: name }) })
const detail = target.extend({ id: name })
const day = 86400000
const visible = new Set([
  'accepted',
  'stored',
  'delivered',
  'read',
  'processing',
  'replied',
  'completed',
  'failed',
  'cancelled',
  'review',
])

function scoped(port: FleetInbox, { project, recipient }: z.infer<typeof target>) {
  const allowed: Scope = (m) =>
    m.project === project &&
    m.recipient.hostId === recipient.hostId &&
    m.recipient.sessionId === recipient.sessionId &&
    port.allowed(m)
  const reason = port.reason(project, recipient)
  if (!reason) return
  const status = port.inbox.status(project, recipient, allowed, reason)
  return { status, reason, inspect: (id: string) => port.inbox.inspect(id, allowed) }
}

function distribution(values: number[]) {
  const count = values.length
  if (!count) return { count, medianMs: null, p95Ms: null }
  values.sort((a, b) => a - b)
  const medianMs = (values[Math.floor((count - 1) / 2)]! + values[Math.floor(count / 2)]!) / 2
  return { count, medianMs, p95Ms: values[Math.ceil(count * 0.95) - 1]! }
}

// Attribute each duration to the end of that interval. A missing milestone
// cannot be replaced by a nearby receipt or by the time of the query.
function samples(now: number) {
  const acceptedToStored: number[] = []
  const storedToRead: number[] = []
  const readToProcessing: number[] = []
  const processingToResult: number[] = []
  function add(values: number[], start?: number, end?: number) {
    if (start === undefined || end === undefined || end < start || end < now - day || end > now) return
    values.push(end - start)
  }
  return {
    observe(history: Event[]) {
      const times = new Map<string, number>()
      for (const { action, at } of history) {
        if (Number.isSafeInteger(at) && at >= 0 && !times.has(action)) times.set(action, at)
      }
      add(acceptedToStored, times.get('accepted'), times.get('stored'))
      add(storedToRead, times.get('stored'), times.get('read'))
      add(readToProcessing, times.get('read'), times.get('processing'))
      add(processingToResult, times.get('processing'), times.get('completed') ?? times.get('failed'))
    },
    summary: () => ({
      acceptedToStored: distribution(acceptedToStored),
      storedToRead: distribution(storedToRead),
      readToProcessing: distribution(readToProcessing),
      processingToResult: distribution(processingToResult),
    }),
  }
}

function queued(message: Message) {
  return message.kind === 'request' && message.phase === 'stored' && !message.review
}

function summarize({ status, inspect }: NonNullable<ReturnType<typeof scoped>>, now: number) {
  const latency = samples(now)
  const batches = new Set<string>()
  let oldest: number | undefined
  let completed = 0,
    failed = 0,
    cancelled = 0,
    review = 0
  for (const { id } of status.messages) {
    const item = inspect(id)
    // Do not return counts from an earlier permission snapshot after revocation.
    if (!item) return
    const { message, history } = item
    if (message.owner) batches.add(message.owner)
    if (message.phase === 'completed') completed++
    if (message.phase === 'failed') failed++
    if (message.phase === 'cancelled') cancelled++
    if (message.review) review++
    if (queued(message) && message.created <= now) oldest = Math.min(oldest ?? now, message.created)
    latency.observe(history)
  }
  return {
    messages: status.messages.length,
    batches: batches.size,
    completed,
    failed,
    cancelled,
    review,
    waiting: status.waiting,
    queuedTurns: status.queuedTurns,
    reason: status.reason,
    oldestWaitMs: oldest === undefined ? null : now - oldest,
    latency: latency.summary(),
  }
}

function read<T>(
  port: FleetInbox,
  input: z.infer<typeof target>,
  select: (view: NonNullable<ReturnType<typeof scoped>>) => T,
) {
  try {
    const view = scoped(port, input)
    if (!view) return
    const result = select(view)
    if (port.reason(input.project, input.recipient) === view.reason) return result
  } catch {
    // A closed session or unavailable authority must be indistinguishable from a denied request.
    return
  }
}

// Mounted only on the authenticated local API. Keep sender-derived IDs out of URLs.
export function mountFleetInbox(app: Hono, port: FleetInbox) {
  app.post('/api/v1/fleet/inbox/summary', async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = target.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.body(null, 400)
    const result = read(port, input.data, (view) => summarize(view, port.now?.() ?? Date.now()))
    return result ? c.json(result) : c.body(null, 404)
  })
  app.post('/api/v1/fleet/inbox/history', async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = detail.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.body(null, 400)
    const { id } = input.data
    const item = read(port, input.data, ({ status, inspect }) =>
      status.messages.some((m) => m.id === id) ? inspect(id) : undefined,
    )
    if (!item) return c.body(null, 404)
    const history = item.history
      .filter((e) => visible.has(e.action) && Number.isSafeInteger(e.at) && e.at >= 0)
      .map(({ action, at }) => ({ action, at }))
    return c.json({ history })
  })
}
