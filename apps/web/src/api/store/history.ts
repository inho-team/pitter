import { isPendingAsk, type AgentHistoryCursor, type AgentItem, type ServerMessage } from '@pitter/protocol'
import { uiText } from '../../i18n/server-text.js'
import type { AgentView } from '../store-types.js'
import type { StoreContext } from './context.js'
import { newId } from './helpers.js'

type Gap = { fromSequence: number; cursor: AgentHistoryCursor }
type Page = Extract<ServerMessage, { type: 'agent.olderPage' }>
// Orca sequences count journal events, not visible rows. Never infer a message count from them.
const FIRST = 31

export function agentHistory(ctx: StoreContext, ref: { hostId: string; sessionId: string }, push: () => void) {
  let items = new Map<string, AgentItem>()
  let older: AgentHistoryCursor | undefined
  let epoch: string | undefined
  let gaps: Gap[] = []
  let loading: string | undefined
  let failed: Gap | 'top' | undefined
  let jumped: string | undefined
  const removed = new Set<string>()

  // Keep the live tail when paging backwards. Re-open the evicted interval on demand.
  function trim(prepend: boolean) {
    if (items.size <= 2000) return
    const rows = [...items.values()].filter((i) => i.kind !== 'handoff')
    if (rows.length <= 2000) return
    const end = prepend && epoch ? rows.length - 200 : rows.length - 1800
    const start = prepend && epoch ? 1600 : 0
    const next = rows[end]?.sequence
    const first = rows[start]?.sequence
    if (epoch && next && first) {
      let from = first
      let to = next
      gaps = gaps.filter((gap) => {
        if (gap.cursor.sequence < first || gap.fromSequence > next) return true
        from = Math.min(from, gap.fromSequence)
        to = Math.max(to, gap.cursor.sequence)
        return false
      })
      if (start) gaps.push({ fromSequence: from, cursor: { epoch, sequence: to } })
      else older = { epoch, sequence: to }
    }
    for (let i = start; i < end; i++) if (!isPendingAsk(rows[i]!)) items.delete(rows[i]!.id)
  }

  function merge(page: Page, gap: Gap | undefined, jump: boolean) {
    const merged = new Map<string, AgentItem>()
    const insert = () => {
      for (const item of page.items) if (!removed.has(item.id)) merged.set(item.id, items.get(item.id) ?? item)
    }
    if (!gap) insert()
    let inserted = false
    for (const [id, item] of items) {
      if (gap && !inserted && item.sequence !== undefined && item.sequence >= gap.cursor.sequence) {
        insert()
        inserted = true
      }
      merged.set(id, item)
    }
    if (gap) {
      if (!inserted) insert()
      gaps = gaps.filter((g) => g !== gap)
      if (page.older && page.older.sequence > gap.fromSequence)
        gaps.push({ fromSequence: gap.fromSequence, cursor: page.older })
    } else {
      if (jump && older && page.items.length) {
        gaps.push({ fromSequence: FIRST, cursor: older })
        jumped = page.reqId
      }
      if (!jump || page.items.length) older = page.older
      else throw new Error(uiText('storeError.history'))
    }
    items = merged
    if (items.size > 2000) trim(!gap || [...items.keys()].indexOf(page.items[0]?.id ?? '') < 1500)
  }

  async function load(gap?: Gap, jump = false) {
    const target = gap?.cursor ?? older
    if (!target || loading || ctx.state.disconnected || (gap && !gaps.includes(gap))) return
    const cursor = jump ? { ...target, sequence: FIRST } : target
    const reqId = newId('req')
    loading = reqId
    failed = undefined
    removed.clear()
    push()
    const timer = setTimeout(() => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.history'))), 32000)
    try {
      const result = ctx.request(reqId)
      ctx.client.send({
        v: 1,
        type: 'agent.older',
        ...ref,
        reqId,
        cursor,
        ...(jump ? { limit: 30 } : {}),
        ...(gap ? { fromSequence: gap.fromSequence } : {}),
      })
      const page = await result
      if (loading !== reqId) return
      if (page.type !== 'agent.olderPage' || page.hostId !== ref.hostId || page.sessionId !== ref.sessionId)
        throw new Error(uiText('storeError.wrongHistory'))
      merge(page, gap, jump)
    } catch {
      if (loading === reqId) failed = gap ?? 'top'
    } finally {
      clearTimeout(timer)
      ctx.pendingAgent.delete(reqId)
      if (loading === reqId) {
        loading = undefined
        removed.clear()
        trim(false)
        push()
      }
    }
  }

  return {
    reset(snapshot?: Extract<ServerMessage, { type: 'agent.snapshot' }>) {
      if (loading) ctx.pendingAgent.get(loading)?.reject(new Error(uiText('storeError.chatChanged')))
      loading = undefined
      older = snapshot?.older
      epoch = older?.epoch ?? snapshot?.historyEpoch
      failed = undefined
      jumped = undefined
      gaps = []
      removed.clear()
      if (snapshot) items = new Map(snapshot.items.map((i) => [i.id, i]))
      else {
        // Ended sessions keep completed messages until a fresh snapshot replaces them.
        for (const [id, item] of items) if (isPendingAsk(item) || item.tool?.state === 'running') items.delete(id)
      }
      trim(false)
    },
    apply(m: Extract<ServerMessage, { type: 'agent.items' }>) {
      for (const i of m.items) {
        const old = items.get(i.id)
        if (!old || old.revision <= i.revision) items.set(i.id, i)
      }
      for (const id of m.removed) {
        items.delete(id)
        if (loading) removed.add(id)
      }
      if (!loading) trim(false)
    },
    view(): Omit<AgentView, 'working'> {
      const rows = [...items.values()]
      const state = (at: Gap | 'top') =>
        loading ? ('loading' as const) : failed === at ? ('failed' as const) : ('ready' as const)
      return {
        items: rows,
        ...(jumped ? { jumped } : {}),
        ...(older
          ? {
              history: {
                state: state('top'),
                load: () => void load(),
                // A context epoch hides the /clear boundary. Only sequential reads can find it safely.
                ...(older.sequence > 200 && !older.epoch.startsWith('context-v1:')
                  ? { jump: () => void load(undefined, true) }
                  : {}),
              },
            }
          : {}),
        ...(gaps.length
          ? {
              gaps: gaps.flatMap((gap) => {
                const beforeId = rows.find((i) => i.sequence !== undefined && i.sequence >= gap.cursor.sequence)?.id
                return beforeId
                  ? [{ id: 'history-gap-' + gap.fromSequence, beforeId, state: state(gap), load: () => void load(gap) }]
                  : []
              }),
            }
          : {}),
      }
    },
  }
}
