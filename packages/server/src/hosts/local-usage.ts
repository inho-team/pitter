import { basename } from 'node:path'
import type { HistoryQuery, HistorySnapshot, TokenCounts, UsageTotals } from '@pitter/protocol'
import { localQuotas } from './local-quota.js'
import type { Store } from '../storage/store.js'
import type { BoundPort } from '../projects/project-ports.js'
import type { OrcaDeps } from '../orca/orca-deps.js'

type Session = { cwd: string; count: number; summary: { agent: string; updatedAt: number; model?: string } }
type Turn = { input: number; output: number; at: number; model?: string }
type Row = Turn & { session: string; project: string }
const day = new Intl.DateTimeFormat('sv-SE')
const tracking = (agent: string) => 'local-usage.enabled.' + agent

export function trackingUsage(store: Store, agent: string) {
  return store.getSetting(tracking(agent), true)
}

// Existing profiles store counts by user message. Index only the timestamp and key once.
type Entry = { id: string; at: number }
function entries(store: Store, prefix: string, count: number) {
  const key = prefix + '.usage-index'
  const cached = store.getSetting<Entry[] | null>(key, null)
  if (cached) return cached
  const index: Entry[] = []
  for (let i = 1; i <= count; i++) {
    const item = store.getSetting<{ kind: string; id: string; observedAt?: number } | null>(prefix + '.item.' + i, null)
    if (item?.kind === 'user' && item.observedAt && store.getSetting(prefix + '.usage.' + item.id, null))
      index.push({ id: item.id, at: item.observedAt })
  }
  store.setSetting(key, index)
  return index
}

export function saveUsage(store: Store, prefix: string, count: number, id: string, turnId: string, turn: Turn) {
  const index = entries(store, prefix, count)
  if (!index.some((entry) => entry.id === id))
    store.setSetting(prefix + '.usage-index', [...index, { id, at: turn.at }])
  store.setSetting(prefix + '.usage.' + id, { turnId, ...turn })
}

function turns(store: Store, provider: string, since: number) {
  const rows: Row[] = []
  for (const session of store.getSetting<string[]>('local-chat.sessions', [])) {
    const prefix = 'local-chat.session.' + session
    const s = store.getSetting<Session | null>(prefix, null)
    if (!s || s.summary.agent !== provider || s.summary.updatedAt < since) continue
    for (const { id, at } of entries(store, prefix, s.count)) {
      if (at < since) continue
      const usage = store.getSetting<Turn | null>(prefix + '.usage.' + id, null)
      if (usage)
        rows.push({
          session,
          project: basename(s.cwd),
          input: usage.input,
          output: usage.output,
          model: usage.model,
          at,
        })
    }
  }
  return rows.sort((a, b) => b.at - a.at)
}
function counts(rows: Row[]): TokenCounts {
  let input = 0,
    output = 0
  for (const r of rows) {
    input += r.input
    output += r.output
  }
  return { input, output, total: input + output, read: 0, write: 0, reasoning: 0 }
}
function totals(rows: Row[]): UsageTotals {
  return {
    ...counts(rows),
    sessions: new Set(rows.map((r) => r.session)).size,
    actions: rows.length,
    cost: null,
    partial: true,
    inferred: false,
  }
}
function group(rows: Row[], key: (row: Row) => string) {
  return Array.from(Map.groupBy(rows, key))
}
function snapshot(rows: Row[], provider: string): HistorySnapshot {
  const groups = (key: (r: Row) => string) => group(rows, key).map(([label, list]) => ({ label, ...totals(list) }))
  return {
    summary: { ...totals(rows), cacheReuseRate: null, zeroCacheReadTurns: null },
    daily: group(rows, (r) => day.format(r.at))
      .map(([day, list]) => ({ day, ...counts(list) }))
      .reverse(),
    models: groups((r) => r.model ?? provider),
    projects: groups((r) => r.project),
    recent: group(rows, (r) => r.session)
      .slice(0, 10)
      .map(([, list]) => {
        const latest = list[0]!
        return {
          ...counts(list),
          project: latest.project,
          model: latest.model ?? null,
          branch: null,
          at: new Date(latest.at).toISOString(),
          minutes: Math.round((latest.at - list.at(-1)!.at) / 60000),
          actions: list.length,
        }
      }),
  }
}
function since(query: Extract<HistoryQuery, { op: 'read' }>) {
  if (query.range === 'all') return 0
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() + 1 - parseInt(query.range, 10))
  return start.getTime()
}
export function localUsage(store: Store): BoundPort<OrcaDeps['usage']> {
  return {
    get: async () => localQuotas(store),
    history: async (_, q) => {
      if (q.op === 'stats') return { stats: null }
      if (q.provider !== 'codex' && q.provider !== 'claude')
        return { report: { enabled: false, failed: true, scanning: false, updated: null } }
      if (q.op === 'track') store.setSetting(tracking(q.provider), q.enabled)
      const enabled = trackingUsage(store, q.provider)
      const report = { enabled, failed: false, scanning: false, updated: Date.now() }
      if (!enabled || q.op !== 'read') return { report }
      const rows = turns(store, q.provider, since(q))
      return { report: { ...report, snapshot: snapshot(rows, q.provider) } }
    },
  }
}
