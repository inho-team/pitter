import type { AgentHistoryCursor, AgentItem } from '@pitter/protocol'
import { badShape, mapAgentItem } from './agent-items.js'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

// Rows from before /clear are not shown again in older pages.
export function transcriptPage(p: Obj) {
  const raw = Array.isArray(p.items) ? p.items : []
  const clear = raw.findLastIndex(
    (r: unknown) => isObj(r) && isObj(r.body) && r.body.kind === 'status' && !!r.body.contextClear,
  )
  const items = (clear < 0 ? raw : raw.slice(clear)).map(mapAgentItem)
  const first = isObj(p.window) ? p.window.oldest : null
  const older =
    clear < 0 &&
    p.hasOlder === true &&
    isObj(first) &&
    typeof first.epoch === 'string' &&
    first.epoch === p.epoch &&
    typeof first.sequence === 'number' &&
    Number.isSafeInteger(first.sequence) &&
    first.sequence > 0
      ? { epoch: first.epoch, sequence: first.sequence }
      : undefined
  return { items, ...(older ? { older } : {}), ...(clear >= 0 ? { cleared: true as const } : {}) }
}

export function olderTranscript(p: unknown, sessionId: string, cursor: AgentHistoryCursor, fromSequence?: number) {
  const method = 'agentSession.history'
  if (
    !isObj(p) ||
    p.sessionId !== sessionId ||
    p.epoch !== cursor.epoch ||
    p.direction !== 'before' ||
    !Array.isArray(p.items) ||
    p.items.some(
      (item: unknown) =>
        !isObj(item) ||
        typeof item.sequence !== 'number' ||
        item.sequence >= cursor.sequence ||
        (fromSequence !== undefined && item.sequence < fromSequence),
    )
  )
    throw badShape(method, p, 'The history belongs to another conversation or is outside the requested range.')
  const page = transcriptPage(p)
  if (page.older && page.older.sequence >= cursor.sequence)
    throw badShape(method, p, 'The start of the older history did not move.')
  // Image paths are stored keyed by the object mapAgentItem created.
  for (const item of page.items as AgentItem[]) item.historical = true
  return page
}
