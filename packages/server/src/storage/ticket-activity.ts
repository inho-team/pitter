import { isDeepStrictEqual } from 'node:util'
import type { Ticket } from '@pitter/protocol'
import type { Activity, Actor } from './ticket-events.js'

export function ticketChanges(previous: Ticket | undefined, next: Ticket, actor: Actor): Activity[] {
  const events: Activity[] = []
  function record(kind: Activity['kind'], data: Activity['data']) {
    events.push({ kind, data, actor, createdAt: next.updatedAt })
  }
  if (!previous) {
    const { title, status, assigneeId, link } = next
    record('made', { title, status, assigneeId, link })
    return events
  }
  for (const [key, kind] of [
    ['status', 'status'],
    ['link', 'linked'],
    ['assigneeId', 'reassigned'],
  ] as const) {
    if (previous[key] !== next[key]) record(kind, { from: previous[key], to: next[key] })
  }
  const edits: Activity['data'] = {}
  for (const key of ['title', 'body', 'tag', 'teamId', 'roomId', 'workspace', 'order'] as const) {
    if (key === 'order' && previous.status !== next.status) continue
    if (!isDeepStrictEqual(previous[key], next[key]))
      edits[key] = { from: previous[key] ?? null, to: next[key] ?? null }
  }
  if (Object.keys(edits).length) record('edited', edits)
  const dispatchFields = ['dispatch', 'thread', 'session', 'runId'] as const
  if (dispatchFields.some((key) => !isDeepStrictEqual(previous[key], next[key])))
    record('dispatch', {
      from: previous.dispatch ?? null,
      to: next.dispatch ?? null,
      runId: next.runId,
      thread: next.thread,
    })
  return events
}
