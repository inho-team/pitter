import * as z from 'zod'
const identifier = z.string().min(1).max(1024)
export const TimelineChat = z.strictObject({ hostId: identifier, sessionId: identifier })
export type TimelineChat = z.infer<typeof TimelineChat>
export const TimelineQuery = TimelineChat.extend({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  before: z.coerce.number().int().positive().optional(),
})
export const TimelineRetention = z.strictObject({ hostId: identifier, days: z.int().min(1).max(30) })
export const TimelineEvent = z.strictObject({
  id: z.uuid(),
  at: z.iso.datetime(),
  durationMs: z.int().nonnegative(),
  hostId: identifier,
  chat: TimelineChat,
  app: z.strictObject({ id: identifier, name: z.string().max(200) }),
  window: z.int().nonnegative().optional(),
  kind: z.enum(['open', 'click', 'action', 'set', 'type', 'paste', 'key', 'scroll', 'drag', 'handover']),
  target: z.string().max(200).optional(),
  chars: z.int().nonnegative().optional(),
  segments: z.int().nonnegative().optional(),
  front: z.boolean(),
  result: z.enum(['sent', 'verified', 'not_verified', 'failed', 'waiting', 'refused', 'stopped', 'handover']),
  resultCode: z
    .enum(['partial', 'unconfirmed', 'locked', 'secure', 'unavailable', 'permission', 'stale', 'interrupted'])
    .optional(),
  shot: z.literal('withheld'),
  reason: z.enum(['secure', 'locked', 'privacy']),
})
export type TimelineEvent = z.infer<typeof TimelineEvent>
// Read-only screen contract. The database deliberately accepts only TimelineEvent.
// The current adapter cannot attest to masking at capture time, so it never supplies a pair.
const thumbnail = z.base64().max(54_612).startsWith('/9j/')
export const TimelineComparison = TimelineEvent.omit({ reason: true, resultCode: true }).extend({
  shot: z.strictObject({ masking: z.literal('verified-at-capture'), before: thumbnail, after: thumbnail }),
  result: z.enum(['sent', 'verified']),
})
export type TimelineStep = TimelineEvent | z.infer<typeof TimelineComparison>
export const TimelinePage = z.strictObject({
  events: z.array(z.union([TimelineEvent, TimelineComparison])),
  before: z.int().positive().optional(),
  count: z.int().nonnegative(),
  bytes: z.int().nonnegative(),
  days: z.int().positive(),
})
export type TimelinePage = z.infer<typeof TimelinePage>
