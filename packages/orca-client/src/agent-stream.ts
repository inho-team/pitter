import { withImages } from './chat-image.js'
import { olderTranscript, transcriptPage } from './transcript-page.js'
import type { PromptSuggestion, AgentCommands, AgentHistoryCursor, AgentItem, AgentSummary } from '@pitter/protocol'
import { parseQueue, type QueueState } from './agent-queue.js'
import { badShape, mapAgentSummary } from './agent-items.js'
import { orca, type RemoteRuntimeTransportCallbacks } from './orca-runtime.js'
import { ensureClientHome, type OrcaConnection } from './rpc.js'
import type { TerminalEnd } from './terminal-stream.js'

import { AGENT_CLIENT_CAPABILITIES, type Obj, isObj, unwrap, call, fenceOf } from './agent-rpc.js'
export type AgentStatusSink = {
  onSnapshot(sessions: AgentSummary[]): void
  onStatus(session: AgentSummary): void
  onRemoved(sessionIds: string[]): void
  onEnd(why: TerminalEnd): void
}

/** The end of a subscription (end, close, error, unknown frame) is reported only once. */
function endOnce(method: string, onEnd: (why: TerminalEnd) => void) {
  let ended = false
  const end = (why: TerminalEnd) => {
    if (ended) return
    ended = true
    onEnd(why)
  }
  const base: Omit<RemoteRuntimeTransportCallbacks, 'onResponse'> = {
    onBinary: () => end({ error: `${method}: received a binary frame` }),
    onError: (e) => end({ error: `${method}: ${e.code}: ${e.message}` }),
    onClose: (code, reason) => end({ ...(code !== undefined ? { code } : {}), reason: reason ?? '' }),
  }
  return { end, isEnded: () => ended, base }
}

export function createAgentStatusCallbacks(hostId: string, sink: AgentStatusSink): RemoteRuntimeTransportCallbacks {
  const method = 'agentSession.subscribeStatus'
  const e = endOnce(method, sink.onEnd)
  return {
    ...e.base,
    onResponse: (response) => {
      if (e.isEnded()) return
      try {
        const f = unwrap(method, response)
        if (f.type === 'snapshot' && Array.isArray(f.sessions))
          sink.onSnapshot(f.sessions.map((s) => mapAgentSummary(hostId, s)))
        else if (f.type === 'status') sink.onStatus(mapAgentSummary(hostId, f.session))
        else if (f.type === 'removed' && Array.isArray(f.sessionIds)) sink.onRemoved(f.sessionIds.map(String))
        else if (f.type === 'end') e.end({ reason: 'end' })
        else throw badShape(method, f, `Unknown frame: ${JSON.stringify(f).slice(0, 300)}`)
      } catch (err) {
        e.end({ error: err instanceof Error ? err.message : String(err) })
      }
    },
  }
}

export async function readToolOutput(conn: OrcaConnection, sessionId: string, itemId: string, revision: number) {
  const method = 'agentSession.item'
  const { item } = await call(conn, method, { sessionId, itemId })
  if (
    !isObj(item) ||
    item.itemId !== itemId ||
    item.revision !== revision ||
    !isObj(item.body) ||
    item.body.kind !== 'tool-call'
  )
    throw badShape(method, item, 'The tool run record changed.')
  const output = item.body.output
  if (
    !isObj(output) ||
    typeof output.head !== 'string' ||
    typeof output.truncated !== 'boolean' ||
    typeof output.byteLength !== 'number'
  )
    throw badShape(method, item, 'There is no tool output.')
  return { text: output.head, ...(output.truncated ? { totalBytes: output.byteLength } : {}) }
}

// Searching skills does not create a session. Uses only the list the host filtered per agent.
export async function workspaceSkills(conn: OrcaConnection, worktreeId: string, agent: string): Promise<AgentCommands> {
  const method = 'skills.discover'
  const r = await call(conn, method, { worktreeId, agent, compact: true }, 10000)
  if (r.compact !== true || !Array.isArray(r.skills))
    throw badShape(method, {}, 'Cannot get the skill list for this agent.')
  const commands: AgentCommands['commands'] = []
  const seen = new Set<string>()
  const safe = (value: unknown): value is string =>
    typeof value === 'string' && value.length <= 200 && /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_.:-]*$/u.test(value)
  for (const row of r.skills) {
    if (!isObj(row)) continue
    const folder =
      typeof row.directoryPath === 'string' ? row.directoryPath.split(/[\\/]/).filter(Boolean).at(-1) : undefined
    const name = row.pluginName
      ? safe(row.pluginName) && safe(folder)
        ? row.pluginName + ':' + folder
        : undefined
      : safe(row.name)
        ? row.name
        : folder
    if (!safe(name) || seen.has(name)) continue
    seen.add(name)
    const description =
      typeof row.description === 'string'
        ? row.description
            .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
            .trim()
            .slice(0, 240)
        : ''
    commands.push({ kind: 'skill', name, ...(description ? { description } : {}) })
  }
  return { commands, pending: false }
}

// Sends only the fields the menu uses to the web and keeps the host's skill paths back.
export async function agentCommands(conn: OrcaConnection, sessionId: string): Promise<AgentCommands> {
  const method = 'agentSession.commands'
  const r = await call(conn, method, { sessionId }, 10_000)
  if (r.commands !== undefined && !Array.isArray(r.commands))
    throw badShape(method, r, 'The command list is not an array.')
  const commands: AgentCommands['commands'] = []
  for (const row of r.commands ?? []) {
    if (
      !isObj(row) ||
      (row.kind !== 'command' && row.kind !== 'skill') ||
      typeof row.name !== 'string' ||
      !row.name ||
      row.name.length > 256 ||
      /[\s\p{Cc}]/u.test(row.name) ||
      /^[/$]/.test(row.name)
    )
      continue
    const item: AgentCommands['commands'][number] = { kind: row.kind, name: row.name }
    for (const field of ['displayName', 'description', 'argumentHint', 'unavailableReason'] as const) {
      const value = row[field]
      if (typeof value === 'string' && value.trim()) item[field] = value.slice(0, 1024)
    }
    if (row.mcp === true) item.mcp = true
    commands.push(item)
  }
  return { commands, pending: r.commandsPending === true }
}

export async function olderAgentPage(
  conn: OrcaConnection,
  sessionId: string,
  cursor: AgentHistoryCursor,
  limit = 200,
  fromSequence?: number,
) {
  const method = 'agentSession.history'
  const r = await call(conn, method, {
    sessionId,
    direction: 'before',
    cursor,
    limit,
    ...(fromSequence ? { fromSequence } : {}),
  })
  return olderTranscript(r.page, sessionId, cursor, fromSequence)
}

export type AgentPage = {
  epoch?: string
  startedAt?: number
  older?: AgentHistoryCursor
  items: AgentItem[]
  fence: number
  working: boolean
  turnId?: string
  queue?: QueueState
}
export type AgentBatch = {
  promptSuggestion?: PromptSuggestion | null
  startedAt?: number
  cleared?: true
  items: AgentItem[]
  removed: string[]
  fence?: number
  working?: boolean
  turnId?: string
  contextPercent?: number
  /** If absent, the queue is unchanged. */
  queue?: QueueState
}
export type AgentStreamSink = {
  onPage(p: AgentPage): void
  onBatch(b: AgentBatch): void
  onEnd(why: TerminalEnd): void
}

const turnIdOf = (latest: unknown) =>
  isObj(latest) && isObj(latest.turn) && typeof latest.turn.turnId === 'string' ? latest.turn.turnId : undefined

function timing(latest: unknown) {
  if (!isObj(latest) || !isObj(latest.turn) || latest.turn.completedAt !== undefined) return {}
  const at = latest.turn.requestedAt ?? latest.turn.startedAt ?? latest.observedAt
  return typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? { startedAt: at } : {}
}

function suggestion(raw: unknown) {
  if (raw === undefined) return {}
  if (
    isObj(raw) &&
    typeof raw.id === 'string' &&
    raw.id &&
    typeof raw.text === 'string' &&
    raw.text.trim() &&
    raw.text.length <= 16384
  )
    return { promptSuggestion: { id: raw.id, text: raw.text } }
  return { promptSuggestion: null }
}

function contextPercent(usage: unknown): number | undefined {
  if (!isObj(usage) || !isObj(usage.used)) return undefined
  const p = usage.used.percentage
  return typeof p === 'number' ? Math.max(0, Math.round(p)) : undefined
}

export function createAgentStreamCallbacks(sessionId: string, sink: AgentStreamSink): RemoteRuntimeTransportCallbacks {
  const method = 'agentSession.subscribe'
  const e = endOnce(method, sink.onEnd)
  const page = (f: Obj): AgentPage => {
    const p = isObj(f.page) ? f.page : {}
    const turnId = turnIdOf(p.latestTurn)
    const queue = parseQueue(method, sessionId, f) ?? parseQueue(method, sessionId, p)
    return {
      ...transcriptPage(p),
      ...(typeof p.epoch === 'string' ? { epoch: p.epoch } : {}),
      ...timing(p.latestTurn),
      fence: fenceOf(f, fenceOf(p, 0)),
      working: p.working === true,
      ...(turnId ? { turnId } : {}),
      ...(queue ? { queue } : {}),
    }
  }
  return {
    ...e.base,
    onResponse: (response) => {
      if (e.isEnded()) return
      try {
        const f = unwrap(method, response)
        if (f.type === 'snapshot' || f.type === 'reset') sink.onPage(page(f))
        else if (f.type === 'batch' && isObj(f.batch)) {
          const b = f.batch
          const turnId = turnIdOf(f.latestTurn)
          const pct = contextPercent(f.contextUsage)
          const queue = parseQueue(method, sessionId, f)
          sink.onBatch({
            ...transcriptPage(b),
            ...timing(f.latestTurn),
            ...suggestion(f.promptSuggestion),
            removed: Array.isArray(b.removedItemIds) ? b.removedItemIds.map(String) : [],
            ...(typeof f.fence === 'number' ? { fence: f.fence } : {}),
            ...(typeof f.working === 'boolean' ? { working: f.working } : {}),
            ...(turnId ? { turnId } : {}),
            ...(pct !== undefined ? { contextPercent: pct } : {}),
            ...(queue ? { queue } : {}),
          })
        } else if (f.type === 'end') e.end({ reason: 'end' })
        else throw badShape(method, f, `Unknown frame: ${JSON.stringify(f).slice(0, 300)}`)
      } catch (err) {
        e.end({ error: err instanceof Error ? err.message : String(err) })
      }
    },
  }
}

/** Subscribes to the device's session status list. */
export async function subscribeAgentStatus(
  conn: OrcaConnection,
  hostId: string,
  sink: AgentStatusSink,
): Promise<{ close(): void }> {
  ensureClientHome()
  const sub = await orca.subscribeRemoteRuntimeTransport(
    conn,
    'agentSession.subscribeStatus',
    {},
    15_000,
    createAgentStatusCallbacks(hostId, sink),
    { clientCapabilities: AGENT_CLIENT_CAPABILITIES },
  )
  return { close: () => sub.close() }
}

/** Subscribes to the conversation items of one session. */
export async function openAgentStream(
  conn: OrcaConnection,
  sessionId: string,
  sink: AgentStreamSink,
  promptSuggestions = false,
): Promise<{ close(): void }> {
  ensureClientHome()
  const sub = await orca.subscribeRemoteRuntimeTransport(
    conn,
    'agentSession.subscribe',
    { sessionId, ...(promptSuggestions ? { capabilities: { promptSuggestions: 1 } } : {}) },
    15_000,
    createAgentStreamCallbacks(sessionId, sink),
    { clientCapabilities: AGENT_CLIENT_CAPABILITIES },
  )
  return { close: () => sub.close() }
}

// The chat UI maps image refs only for user messages. Export also needs generated images.
// Keep missing paths as slots so a failed read becomes an explicit attachment gap.
function archiveItems(raw: unknown[], items: AgentItem[]) {
  // transcriptPage may drop the prefix before a context clear.
  const offset = raw.length - items.length
  return items.map((item, i) => {
    const row = raw[offset + i]
    if (!isObj(row) || !isObj(row.body) || !Array.isArray(row.body.blocks)) return item
    const refs = row.body.blocks.filter(isObj).filter((b) => b.type === 'image-ref')
    return withImages(
      item,
      refs.map((b) => (typeof b.path === 'string' ? b.path : '')),
    )
  })
}

/** Use only after a live status subscription confirms the session host is running. */
export async function archivePage(conn: OrcaConnection, sessionId: string, cursor?: AgentHistoryCursor) {
  const method = 'agentSession.history'
  const request = cursor ? { direction: 'before', cursor } : { direction: 'tail' }
  const result = await call(conn, method, { sessionId, ...request, limit: 200 })
  const p = result.page
  if (!isObj(p) || p.sessionId !== sessionId || !Array.isArray(p.items) || typeof p.hasOlder !== 'boolean')
    throw badShape(method, p, 'Expected a page of the requested conversation.')
  const page = cursor ? olderTranscript(p, sessionId, cursor) : transcriptPage(p)
  const provider = result.providerSession
  return {
    items: archiveItems(p.items, page.items),
    older: page.older,
    providerId: isObj(provider) && typeof provider.id === 'string' ? provider.id : undefined,
    incomplete:
      !!page.cleared || (p.hasOlder && !page.older) || p.items.some((item) => isObj(item) && item.shortened === true),
  }
}
