import { HandoffHistory } from './handoff-history.js'
import type { HandoffRequest, AgentServerMessage } from '@pitter/protocol'
import { saveUsage, trackingUsage } from '../hosts/local-usage.js'
import { consumeApproval } from '../shared/send-budget.js'
import type { AgentUsage } from '../hosts/agent-usage.js'
import { randomUUID } from 'node:crypto'
import { cleanChatTitle, type ClientMessage } from '@pitter/protocol'
import type { prepareFiles } from './local-session-files.js'
import type { AgentImage, AgentItem, AgentSummary, UsageWindow } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { publicQueue, type LocalQueue } from './local-queue.js'

export type Limit = {
  item: AgentItem
  resetsAt: number
  kinds: UsageWindow['kind'][]
}
export type Session = {
  profile?: import('../hosts/local-profile-files.js').ProfileRef
  awaitingSlot?: boolean
  continuation?: boolean
  limit?: Limit
  directTurn?: boolean
  automation?: string
  queue?: LocalQueue
  summary: AgentSummary
  cwd: string
  providerId?: string
  phase: 'opening' | 'sending' | 'running' | 'idle' | 'uncertain' | 'closed'
  tempId?: string
  startedAt: number
  userId: string
  turnId?: string
  usage?: { input: number; output: number }
  lastEvent: number
  count: number
}
type Outcome = { status: 'done' | 'failed' | 'uncertain' | 'canceled'; turnId?: string; text?: string }
export type Receipt = {
  key: string
  digest: string
  sessionId: string
  admission?: 'queued' | 'submitted'
  outcome?: Outcome
}
const index = 'local-chat.sessions'
const key = (id: string) => 'local-chat.session.' + id

export function control(s: Session) {
  const { hostId, sessionId } = s.summary
  const working = s.phase === 'opening' || s.phase === 'sending' || s.phase === 'running'
  return { hostId, sessionId, working, ...(working ? { startedAt: s.startedAt, turnId: s.turnId ?? s.userId } : {}) }
}

// Settings outside the channel key are local. Stream revisions update only the
// item and its checkpoint, never rewrite old history or attachment contents.
export class LocalHistory {
  readonly handoffs: HandoffHistory
  readonly sessions = new Map<string, Session>()

  list(hostId: string): AgentSummary[] {
    return [...this.sessions.values()]
      .filter((s) => s.summary.hostId === hostId && s.phase !== 'closed')
      .map((s): AgentSummary => {
        // Keep the folder reserved across the checkpoint before the next queued turn.
        if (s.phase === 'idle' && s.queue?.messages.length && !s.queue.paused)
          return { ...s.summary, status: 'working' }
        return { ...s.summary }
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  constructor(private readonly store: Store) {
    this.handoffs = new HandoffHistory(store)
    for (const id of store.getSetting<string[]>(index, [])) {
      const row = store.getSetting<Session | null>(key(id), null)
      if (row) {
        const queue = store.getSetting<LocalQueue | null>(key(id) + '.queue', null)
        this.sessions.set(id, queue ? { ...row, queue } : row)
      }
    }
  }

  private readonly waits = new Map<string, Set<(error?: Error) => void>>()

  waitForOutcome(key: string, timeoutMs: number) {
    return new Promise<void>((resolve, reject) => {
      const waits = this.waits.get(key) ?? new Set()
      const finish = (error?: Error) => {
        clearTimeout(timer)
        waits.delete(finish)
        if (!waits.size) this.waits.delete(key)
        if (error) reject(error)
        else resolve()
      }
      const timer = setTimeout(finish, timeoutMs)
      waits.add(finish)
      this.waits.set(key, waits)
    })
  }

  cancelWaits() {
    for (const waits of this.waits.values())
      for (const finish of waits)
        finish(new Error('The reply was interrupted. Check what changed before starting a new chat.'))
  }

  receipt(id: string) {
    return this.store.getSetting<Receipt | null>(id, null)
  }

  items(s: Session) {
    const prefix = key(s.summary.sessionId)
    return Array.from({ length: s.count }, (_, i) => {
      const item = this.store.getSetting<AgentItem | null>(prefix + '.item.' + (i + 1), null)
      if (!item) throw new Error('This is not a record of the open conversation.')
      return item
    })
  }

  snapshot(s: Session): Extract<AgentServerMessage, { type: 'agent.snapshot' }> {
    const { hostId, sessionId } = s.summary
    return {
      v: 1,
      type: 'agent.snapshot',
      ...control(s),
      queue: publicQueue(s.queue),
      historyEpoch: sessionId,
      items: [...this.handoffs.markers(hostId, sessionId), ...this.items(s)],
    }
  }

  image(hostId: string, id: string, itemId: string, n: number) {
    const s = this.sessions.get(id)
    if (!s || s.phase === 'closed' || s.summary.hostId !== hostId || !Number.isSafeInteger(n) || n < 0)
      return { ok: false } as const
    return this.store.getSetting<AgentImage>(key(id) + '.image.' + itemId + '.' + n, { ok: false })
  }

  private complete(key: string, sessionId: string, outcome: Outcome): Receipt {
    const old = this.receipt(key)
    if (!old?.admission || old.sessionId !== sessionId || old.outcome)
      throw new Error('This request has already ended or changed.')
    return { ...old, outcome }
  }

  terminalReceipt(s: Session, items: AgentItem[], label: string, uncertain: boolean) {
    if (!s.automation) return
    const status = uncertain
      ? 'uncertain'
      : label === 'completed'
        ? 'done'
        : label === 'interrupted'
          ? 'canceled'
          : 'failed'
    const text = status === 'done' ? items.findLast((i) => i.kind === 'assistant')?.text : undefined
    return this.complete(s.automation, s.summary.sessionId, { status, turnId: s.turnId, text })
  }

  private account?: (session: Session, items: AgentItem[]) => void
  meter(
    ledger: AgentUsage,
    describe: (
      host: string,
      session: string,
      tree: string,
    ) => { bot?: { id: string; name: string } | undefined; project?: { id: string; name: string } | undefined },
  ) {
    // Count only provider dispatches. Editing or removing queued text costs no allowance.
    this.account = ({ summary, userId, phase, usage, automation }, items) => {
      const request = 'local:' + userId
      const user = items.find((i) => i.id === userId && i.kind === 'user' && i.revision === 1)
      if (user && phase === 'opening') {
        const labels = describe(summary.hostId, summary.sessionId, summary.worktreeId)
        ledger.reserve(
          {
            ...labels,
            request,
            session: JSON.stringify([summary.hostId, summary.sessionId]),
            inputBytes: Buffer.byteLength(user.text ?? ''),
          },
          consumeApproval(summary.sessionId, automation),
        )
      }
      const turn = items.find((i) => i.kind === 'turn')
      if (turn && phase === 'idle')
        ledger.complete(
          request,
          turn.label === 'completed' ? 'success' : turn.label === 'interrupted' ? 'cancellation' : 'failure',
          usage && trackingUsage(this.store, summary.agent) ? usage : undefined,
        )
    }
  }

  private link(s: Session, handoff: HandoffRequest) {
    const source = this.sessions.get(handoff.sessionId)
    if (
      !source ||
      source.phase !== 'idle' ||
      source.queue?.messages.length ||
      source.summary.hostId !== s.summary.hostId ||
      source.summary.worktreeId !== s.summary.worktreeId ||
      source.cwd !== s.cwd
    )
      throw new Error('The source conversation changed. Open it again to hand off.')
    this.handoffs.writable(s.summary.hostId, handoff.sessionId)
    this.handoffs.record(source.summary, s.summary, handoff)
    const { hostId } = s.summary
    const { sessionId } = handoff
    return {
      v: 1 as const,
      type: 'agent.items' as const,
      hostId,
      sessionId,
      items: this.handoffs.markers(hostId, sessionId),
      removed: [],
    }
  }

  private updates(next: Session, items: AgentItem[]) {
    const updates = items.map((item) => ({ ...item, sequence: item.sequence ?? ++next.count }))
    const oldLimit = this.sessions.get(next.summary.sessionId)?.limit?.item
    if (next.limit) next.limit = { ...next.limit, item: updates.at(-1)! }
    else if (oldLimit?.sequence)
      updates.unshift({
        ...oldLimit,
        sequence: oldLimit.sequence,
        revision: oldLimit.revision + 1,
        recovery: next.continuation ? 'sent' : 'stopped',
        retryLimit: undefined,
      })
    return updates
  }

  save(s: Session, items: AgentItem[], receipt?: Receipt, images?: AgentImage[], handoff?: HandoffRequest) {
    const id = s.summary.sessionId
    const prefix = key(id)
    const next = { ...s, lastEvent: s.lastEvent + 1, summary: { ...s.summary, updatedAt: Date.now() } }
    const updates = this.updates(next, items)
    const { queue, ...checkpoint } = next
    const previous = this.sessions.get(id)?.queue
    const queueChanged = previous !== queue
    const receipts = receipt ? [receipt] : []
    if (queueChanged) {
      // Editing replaces a queued prompt. Moving it retains the original request.
      for (const { automation } of previous?.messages ?? []) {
        if (automation && automation !== s.automation && !queue?.messages.some((m) => m.automation === automation))
          receipts.push(this.complete(automation, id, { status: 'canceled' }))
      }
    }
    let link: Extract<AgentServerMessage, { type: 'agent.items' }> | undefined
    this.store.transaction(() => {
      if (items.length) this.account?.(s, items)
      if (!this.sessions.has(id)) this.store.setSetting(index, [...this.sessions.keys(), id])
      const track = !s.usage || trackingUsage(this.store, s.summary.agent)
      this.store.setSetting(prefix, track ? checkpoint : { ...checkpoint, usage: undefined })
      if (queueChanged) this.store.setSetting(prefix + '.queue', queue ?? null)
      for (const entry of receipts) this.store.setSetting(entry.key, entry)
      if (s.usage && s.turnId && track && items.some((i) => i.kind === 'turn'))
        saveUsage(this.store, prefix, s.count, s.userId, s.turnId, {
          at: s.startedAt,
          model: s.summary.model,
          ...s.usage,
        })
      for (const item of updates) this.store.setSetting(prefix + '.item.' + item.sequence, item)
      images?.forEach((image, n) => this.store.setSetting(prefix + '.image.' + s.userId + '.' + n, image))
      if (handoff) link = this.link(s, handoff)
    })
    this.sessions.set(id, next)
    for (const entry of receipts) if (entry.outcome) for (const finish of this.waits.get(entry.key) ?? []) finish()
    return { next, updates, queueChanged, link }
  }
}

export function terminalItems(s: Session, items: AgentItem[], label: string, reason?: string) {
  const updates: AgentItem[] = []
  for (const item of items) {
    const revision = item.revision + 1
    if (item.ask?.state === 'pending')
      updates.push({ ...item, revision, historical: true, ask: { ...item.ask, state: 'cancelled' } })
    if (item.approval?.state === 'pending')
      updates.push({ ...item, revision, historical: true, approval: { ...item.approval, state: 'resolved' } })
    if (item.tool?.state === 'running')
      updates.push({ ...item, revision, tool: { ...item.tool, state: 'interrupted' } })
  }
  const turnId = s.turnId ?? s.userId
  if (reason) updates.push({ kind: 'status', revision: 1, id: 'status:' + s.userId, turnId, text: reason })
  updates.push({ kind: 'turn', id: 'turn:' + s.userId, turnId, label, revision: 1 })
  return updates
}

export function opening(
  m: Extract<ClientMessage, { type: 'agent.create' | 'agent.send' }>,
  old: Session | undefined,
  sessionId: string,
  cwd: string,
  files: ReturnType<typeof prepareFiles>,
) {
  const at = Date.now()
  const { agent, worktreeId, model, effort } = m.type === 'agent.create' ? m : old!.summary
  const summary: AgentSummary = {
    hostId: m.hostId,
    sessionId,
    agent,
    worktreeId,
    status: 'working',
    updatedAt: at,
    title: (old?.count ? old.summary.title : undefined) ?? cleanChatTitle(m.text) ?? files.paths[0]?.name ?? agent,
    model,
    effort,
    lastMessage: m.text.slice(0, 512),
  }
  const s: Session = {
    summary,
    cwd,
    phase: 'opening',
    continuation: !!old?.limit && m.reqId === 'recovery:' + old.userId,
    queue: old?.queue,
    providerId: old?.providerId,
    tempId: files.tempId,
    startedAt: at,
    userId: randomUUID(),
    count: old?.count ?? 0,
    lastEvent: old?.lastEvent ?? 0,
  }
  const user: AgentItem = {
    kind: 'user',
    id: s.userId,
    turnId: s.userId,
    observedAt: at,
    revision: 1,
    text: m.text,
    ...(files.paths.length ? { files: files.paths.map((f) => f.name), images: files.images.length } : {}),
  }
  return { s, user }
}
