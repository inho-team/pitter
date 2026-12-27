import type { AgentBatch, AgentPage, QueueState } from '@pitter/orca-client'
import { isPendingAsk, type AgentItem } from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import type { SessionControl } from './session-control.js'

export type Entry = {
  control: SessionControl
  hostId: string
  sessionId: string
  viewers: Set<Viewer>
  readers: Set<Viewer>
  suggesting: boolean
  suggestion?: AgentBatch['promptSuggestion']
  stream?: { close(): void }
  opening?: Promise<void>
  ready: boolean
  startedAt?: number | undefined
  epoch?: string | undefined
  older?: AgentPage['older']
  historyDetails: Map<string, AgentItem>
  items: Map<string, AgentItem>
  fence: number
  working: boolean
  turnId?: string
  contextPercent?: number
  queue?: QueueState
  gen: number
}

export function trimHistory(e: Entry) {
  if (e.items.size <= 2000) return
  for (const [id, item] of e.items) {
    if (isPendingAsk(item)) continue
    if (e.items.size <= 2000) {
      if (e.epoch && item.sequence) e.older = { epoch: e.epoch, sequence: item.sequence }
      break
    }
    e.items.delete(id)
  }
}

export function nextSuggestion(e: Entry, b: AgentBatch) {
  const suggestion = e.suggesting
    ? e.working || e.queue?.cards.length || b.items.some((i) => i.kind === 'user')
      ? null
      : b.promptSuggestion
    : undefined
  if (suggestion !== undefined) e.suggestion = suggestion
  return suggestion
}

export function updateTurn(e: Entry, b: AgentBatch) {
  if (b.fence !== undefined && b.fence > e.fence) e.fence = b.fence
  if (b.working !== undefined || b.turnId || b.cleared) e.control.started()
  if (b.working !== undefined) e.working = b.working
  if (!e.working || b.cleared || (b.turnId && b.turnId !== e.turnId)) e.startedAt = undefined
  if (e.working && b.startedAt) e.startedAt = b.startedAt
  if (b.cleared || b.working === false) e.turnId = undefined
  else if (b.turnId) e.turnId = b.turnId
  e.control.update(e.turnId, !!b.cleared || b.working === false)
  if (b.contextPercent !== undefined) e.contextPercent = b.contextPercent
  if (b.queue) e.queue = b.queue
}

export function removePending(e: Entry, removed: string[]) {
  for (const [id, item] of e.items) {
    if (isPendingAsk(item) || item.tool?.state === 'running') {
      e.items.delete(id)
      removed.push(id)
    }
  }
}
