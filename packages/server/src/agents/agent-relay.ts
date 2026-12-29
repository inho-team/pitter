import { type Entry, trimHistory, nextSuggestion, updateTurn, removePending } from './relay-entry.js'
import { historyBudget } from './history-budget.js'
import type { UsageRecovery } from './usage-recovery.js'
import { SessionControl } from './session-control.js'
import type { Store } from '../storage/store.js'
import { HandoffHistory } from './handoff-history.js'
import {
  imagePath,
  publicQueue,
  QueuedGone,
  QuestionGone,
  type AgentBatch,
  type AgentPage,
  type OrcaConnection,
  type QueueState,
  type TerminalEnd,
} from '../orca/client.js'
import { isPendingAsk, type AgentItem, type ClientMessage, type QueueAction } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Viewer } from '../terminals/terminal-relay.js'

function decision(a: Extract<ClientMessage, { type: 'agent.approve' | 'agent.answer' }>, item?: AgentItem) {
  if (a.type === 'agent.answer') return 'answered'
  const intent = item?.approval?.options.find((o) => o.id === a.optionId)?.intent ?? ''
  if (/^(allow|accept|approve|yes)(_|$)/i.test(intent)) return 'approved'
  if (/^(deny|reject|decline|no)(_|$)/i.test(intent)) return 'denied'
  return 'responded'
}

function pendingQuestion(item: AgentItem, revision: number) {
  return isPendingAsk(item) && item.revision === revision && item.kind === 'question'
}

export type AgentRelayOptions = {
  local?: import('./local-views.js').LocalViews
  store?: Pick<Store, 'getSetting' | 'setSetting' | 'transaction'>
  assistant?(hostId: string, sessionId: string): boolean
  deps: Pick<
    OrcaDeps,
    | 'stopAgent'
    | 'closeAgentSession'
    | 'openAgentStream'
    | 'holdAgentSession'
    | 'sendAgentMessage'
    | 'clearAgentSession'
    | 'changeQueue'
    | 'respondApproval'
    | 'respondQuestion'
  >
  connection: (hostId: string) => OrcaConnection
  capabilities: (hostId: string) => readonly string[]
  clientId: string
  log: (line: string) => void
}

const key = (hostId: string, sessionId: string) => JSON.stringify([hostId, sessionId])
const QUEUES = 'agent-session.queued-messages.v2'
const QUEUE_EDITS = 'agent-session.queued-message-edit.v1'
const QUEUE_MOVES = 'agent-session.queued-message-reorder.v1'
const INSTALLS_HOST = 'agent-session.subscribe-installs-host.v1'

function endReason(why: TerminalEnd): string {
  if (why.error) return why.error
  if (why.reason === 'end') return 'end'
  return `closed ${why.code ?? '?'} ${why.reason ?? ''}`.trim()
}

/**
 * Several screens share one agent session subscription. For each itemId, only the item with the highest revision is kept.
 * A screen that joins late gets a bounded tail (agent.snapshot), then the items that change (agent.items).
 * The fence used for writing and the turnId used for stopping are also kept here.
 */
export class AgentRelay {
  readonly local: AgentRelayOptions['local']
  private readonly entries = new Map<string, Entry>()
  // Fences of sessions no screen has attached to yet (from the create response). Moved to the entry when the first screen attaches.
  private readonly loose = new Map<string, number>()

  onResponse?: (
    kind: 'approved' | 'denied' | 'answered' | 'responded',
    target: { hostId: string; sessionId: string },
  ) => void
  recovery?: UsageRecovery
  updateUsage(hostId: string, sessionId: string) {
    const e = this.entries.get(key(hostId, sessionId))
    const items = e && this.recovery?.observe(hostId, sessionId, e.items, e.working, false)
    if (items?.length) this.publishItems(hostId, sessionId, items)
  }
  private publishItems(hostId: string, sessionId: string, items: AgentItem[]) {
    for (const v of this.entries.get(key(hostId, sessionId))?.viewers ?? [])
      v.send({ v: 1, type: 'agent.items', hostId, sessionId, items, removed: [] })
  }
  async retryLimit(viewer: Viewer, hostId: string, sessionId: string, itemId: string) {
    const e = this.attached(viewer, hostId, sessionId)
    if (!this.recovery || !e.items.get(itemId)?.retryLimit || e.working || e.control.activeSend)
      throw new Error('The conversation changed.')
    await this.recovery.retry(hostId, sessionId, itemId)
  }
  readonly handoffs: HandoffHistory
  constructor(private readonly opts: AgentRelayOptions) {
    this.local = opts.local
    this.handoffs = new HandoffHistory(opts.store, (h, s, items) => this.publishItems(h, s, items), opts.log)
  }
  private suggestionsEnabled = false

  setPromptSuggestions(enabled: boolean) {
    if (this.suggestionsEnabled === enabled) return
    this.suggestionsEnabled = enabled
    for (const entry of this.entries.values()) this.syncStream(entry)
  }

  // Orca takes the choice about suggestions only when a subscription starts. When only the watching subscription is left, suggestions stop.
  private syncStream(e: Entry) {
    const wanted =
      this.suggestionsEnabled &&
      e.readers.size > 0 &&
      this.opts.capabilities(e.hostId).includes('agent-session.prompt-suggestions.v1')
    if (wanted !== e.suggesting) {
      e.suggesting = wanted
      e.suggestion = undefined
      e.gen++
      e.stream?.close()
      e.stream = undefined
      e.opening = undefined
    }
    if (!e.stream && !e.opening) e.opening = this.open(e)
  }

  async attach(viewer: Viewer, hostId: string, sessionId: string, suggestions = false): Promise<void> {
    if (this.local) return this.local.attach(viewer, hostId, sessionId)
    const k = key(hostId, sessionId)
    let entry = this.entries.get(k)
    if (!entry) {
      const control = new SessionControl(() => {
        if (!entry || this.entries.get(k) !== entry) return
        for (const v of entry.viewers)
          v.send({
            v: 1,
            type: 'agent.items',
            hostId,
            sessionId,
            items: [],
            removed: [],
            stopping: control.state ?? null,
            sending: control.activeSend,
          })
      }, this.opts.log)
      entry = {
        control,
        hostId,
        sessionId,
        readers: new Set(),
        suggesting: false,
        viewers: new Set(),
        ready: false,
        historyDetails: new Map(),
        items: new Map(),
        fence: this.loose.get(k) ?? 0,
        working: false,
        gen: 0,
      }
      this.entries.set(k, entry)
      this.loose.delete(k)
    }
    entry.viewers.add(viewer)
    if (suggestions) entry.readers.add(viewer)
    else entry.readers.delete(viewer)
    this.syncStream(entry)
    if (entry.ready) viewer.send(this.snapshot(entry, viewer))
    await entry.opening
  }

  detach(viewer: Viewer, hostId: string, sessionId: string): void {
    if (this.local) return this.local.detach(viewer, hostId, sessionId)
    const entry = this.entries.get(key(hostId, sessionId))
    if (!entry) return
    entry.viewers.delete(viewer)
    entry.readers.delete(viewer)
    if (entry.viewers.size === 0) this.drop(entry)
    else this.syncStream(entry)
  }

  detachAll(viewer: Viewer): void {
    if (this.local) return this.local.detachAll(viewer)
    for (const e of this.entries.values()) if (e.viewers.has(viewer)) this.detach(viewer, e.hostId, e.sessionId)
  }

  state(hostId: string, sessionId: string): { fence: number; turnId?: string; working: boolean } {
    if (this.local) return this.local.sessions.state(hostId, sessionId)
    const e = this.entries.get(key(hostId, sessionId))
    return {
      fence: e?.fence ?? this.loose.get(key(hostId, sessionId)) ?? 0,
      working: e?.working ?? false,
      ...(e?.turnId ? { turnId: e.turnId } : {}),
    }
  }

  private attached(viewer: Viewer, hostId: string, sessionId: string) {
    const e = this.entries.get(key(hostId, sessionId))
    if (!e?.viewers.has(viewer)) throw new Error('The conversation is no longer open.')
    return e
  }
  checkHandoff(viewer: Viewer, hostId: string, sessionId: string) {
    const e = this.attached(viewer, hostId, sessionId)
    this.handoffs.writable(hostId, sessionId)
    if (
      !e.ready ||
      e.working ||
      e.control.activeSend ||
      e.control.closing ||
      e.queue?.cards.length ||
      [...e.items.values()].some((i) => !i.historical && isPendingAsk(i)) ||
      this.opts.assistant?.(hostId, sessionId)
    )
      throw new Error('The conversation is not available for handoff.')
  }
  async stop(viewer: Viewer, hostId: string, sessionId: string, expected?: string) {
    const e = this.attached(viewer, hostId, sessionId)
    if ((expected && expected !== e.turnId) || (!e.working && !e.control.activeSend))
      throw new Error('This turn has already ended.')
    const conversationStop = this.opts.capabilities(hostId).includes('agent-session.conversation-stop.v1')
    return e.control.stop(e.working ? e.turnId : undefined, conversationStop, async (turnId) => {
      await this.opts.deps.stopAgent(this.opts.connection(hostId), sessionId, e.fence, {
        conversationStop,
        ...(turnId ? { turnId } : {}),
      })
    })
  }
  async forceStop(viewer: Viewer, hostId: string, sessionId: string, id: string) {
    const e = this.attached(viewer, hostId, sessionId)
    if (this.opts.assistant?.(hostId, sessionId)) throw new Error('The assistant main session cannot be closed.')
    await e.control.force(id, () => this.opts.deps.closeAgentSession(this.opts.connection(hostId), sessionId))
    if (this.entries.get(key(hostId, sessionId)) !== e) return
    this.drop(e)
    for (const v of e.viewers) v.send({ v: 1, type: 'agent.ended', hostId, sessionId, reason: 'forced' })
  }

  /** 다른 화면에서 이미 처리한 승인은 전달하지 않는다. 아직 받지 못한 항목은 기기가 revision으로 판정한다. */
  approvalFence(hostId: string, sessionId: string, itemId: string, revision: number): number {
    const item = this.entries.get(key(hostId, sessionId))?.items.get(itemId)
    if (item && (item.kind !== 'approval' || !isPendingAsk(item) || item.revision !== revision))
      throw new QuestionGone()
    return this.state(hostId, sessionId).fence
  }

  // Hold the displayed revision through acceptance until a stream update replaces it.
  private readonly replying = new WeakSet<AgentItem>()
  private reserve(item: AgentItem | undefined) {
    if (!item) return
    if (this.replying.has(item)) throw new QuestionGone()
    this.replying.add(item)
  }

  private checkApproval(
    a: Extract<ClientMessage, { type: 'agent.approve' }>,
    item: AgentItem | undefined,
    requirePending: boolean,
  ) {
    if (this.opts.assistant?.(a.hostId, a.sessionId)) throw new QuestionGone()
    if (requirePending && !item?.approval?.options.some((o) => o.id === a.optionId)) throw new QuestionGone()
  }

  private respondLocal(
    local: import('./local-views.js').LocalViews,
    a: Extract<ClientMessage, { type: 'agent.approve' | 'agent.answer' }>,
    requirePending: boolean,
  ) {
    const { hostId, sessionId, itemId } = a
    if (a.type !== 'agent.approve' || (requirePending && !local.attached(hostId, sessionId))) throw new QuestionGone()
    const item = local.sessions.snapshot(hostId, sessionId).items.find((i) => i.id === itemId)
    this.checkApproval(a, item, requirePending)
    local.sessions.approve(a)
    this.onResponse?.(decision(a, item), { hostId, sessionId })
  }

  /** HTTP notification replies must match the prompt currently displayed by a connected screen. */
  async respond(a: Extract<ClientMessage, { type: 'agent.approve' | 'agent.answer' }>, requirePending = false) {
    const { hostId, sessionId, itemId, revision } = a
    this.handoffs.writable(hostId, sessionId)
    if (this.local) return this.respondLocal(this.local, a, requirePending)
    const entry = this.entries.get(key(hostId, sessionId))
    const item = entry?.items.get(itemId)
    const approval = a.type === 'agent.approve'
    if (requirePending && !item) throw new QuestionGone()
    if (!approval && item && !pendingQuestion(item, revision)) throw new QuestionGone()
    if (approval) this.checkApproval(a, item, requirePending)
    const conn = this.opts.connection(hostId)
    const fence = approval
      ? this.approvalFence(hostId, sessionId, itemId, revision)
      : this.state(hostId, sessionId).fence
    this.reserve(item)
    try {
      if (approval)
        await this.opts.deps.respondApproval(conn, sessionId, fence, { itemId, revision, optionId: a.optionId })
      else
        await this.opts.deps.respondQuestion(
          conn,
          sessionId,
          fence,
          { itemId, revision, answers: a.answers },
          { structured: this.opts.capabilities(hostId).includes('agent-session.question-answers.v1') },
        )
    } catch (e) {
      if (item) this.replying.delete(item)
      if (e instanceof QuestionGone && item && entry?.items.get(itemId) === item) {
        entry.items.delete(itemId)
        for (const viewer of entry.viewers)
          viewer.send({ v: 1, type: 'agent.items', hostId, sessionId, items: [], removed: [itemId] })
      }
      throw e
    }
    this.onResponse?.(decision(a, item), { hostId, sessionId })
  }

  /** Paths of images attached to messages in the chats open now. No other path may be read. */
  imagePath(hostId: string, sessionId: string, itemId: string, index: number): string | undefined {
    const e = this.entries.get(key(hostId, sessionId))
    return imagePath(e?.items.get(itemId) ?? e?.historyDetails.get(itemId), index)
  }

  cachedOutput(viewer: Viewer, hostId: string, sessionId: string, itemId: string, revision: number) {
    const e = this.entries.get(key(hostId, sessionId))
    if (!e?.viewers.has(viewer)) return null
    const item = e.items.get(itemId) ?? e.historyDetails.get(itemId)
    if (item?.revision !== revision || !item.tool?.output) return null
    return { text: item.tool.output, ...(item.tool.outputBytes ? { totalBytes: item.tool.outputBytes } : {}) }
  }

  async older<T extends { items: AgentItem[] }>(
    viewer: Viewer,
    hostId: string,
    sessionId: string,
    epoch: string,
    read: () => Promise<T>,
  ): Promise<T> {
    const k = key(hostId, sessionId)
    const e = this.entries.get(k)
    if (!e?.viewers.has(viewer) || e.older?.epoch !== epoch)
      throw new Error('This is not a record of the open conversation.')
    const details = e.historyDetails
    const page = await read()
    if (this.entries.get(k) !== e || !e.viewers.has(viewer) || details !== e.historyDetails)
      throw new Error('The conversation changed while the history was being read.')
    const legacy = !this.opts.capabilities(hostId).includes('agent-session.item-detail.v1')
    for (const item of page.items) {
      if ((item.images || (legacy && item.tool?.output)) && !e.items.has(item.id)) details.set(item.id, item)
    }
    while (details.size > 2000) details.delete(details.keys().next().value!)
    return page
  }

  setFence(hostId: string, sessionId: string, fence: number): void {
    const k = key(hostId, sessionId)
    const e = this.entries.get(k)
    if (e) {
      if (fence > e.fence) e.fence = fence
    } else if (fence > (this.loose.get(k) ?? 0)) this.loose.set(k, fence)
  }

  /** With queue, the device holds the message while the agent is working. Older devices that cannot hold it take it right away. */
  async send(hostId: string, sessionId: string, text: string, images: string[] = [], queue = false): Promise<void> {
    this.handoffs.writable(hostId, sessionId)
    this.recovery?.supersede(hostId, sessionId, true)
    const e = this.entries.get(key(hostId, sessionId))
    if (e?.control.closing) throw new Error('The conversation is closing.')
    const at = [this.opts.connection(hostId), sessionId, this.state(hostId, sessionId).fence] as const
    // `/clear` is not something said to the agent; orca carries it out.
    const clear = images.length ? null : /^\/clear(?:\s+(\S[\s\S]*))?$/i.exec(text.trim())
    if (clear?.[1]) throw new Error('Text cannot follow /clear. Clear the conversation, then send the text separately.')
    const finish = !clear && e && !e.working ? e.control.begin() : undefined
    try {
      const { fence } = clear
        ? await this.opts.deps.clearAgentSession(...at)
        : queue && this.opts.capabilities(hostId).includes(QUEUES)
          ? await this.opts.deps.sendAgentMessage(...at, text, images, { queue })
          : await this.opts.deps.sendAgentMessage(...at, text, ...(images.length ? [images] : []))
      this.setFence(hostId, sessionId, fence)
      finish?.(false)
    } catch (error) {
      finish?.(true)
      throw error
    }
  }

  async changeQueue(hostId: string, sessionId: string, action: QueueAction): Promise<void> {
    const e = this.entries.get(key(hostId, sessionId))
    this.handoffs.writable(hostId, sessionId)
    let a = action
    if (a.op === 'edit') {
      const { messageId } = a
      const card = e?.queue?.cards.find((c) => c.id === messageId)
      if (!card) throw new QueuedGone()
      // The screen does not know attachment references. Put them back after the edited text.
      a = { ...a, text: a.text + card.tail }
    }
    await this.opts.deps.changeQueue(this.opts.connection(hostId), sessionId, e?.fence ?? 0, a)
  }

  /** The queue to send to the screen. Edits and reordering the device does not know are reported as unavailable. */
  private queueOf(hostId: string, state: QueueState) {
    const can = this.opts.capabilities(hostId)
    const q = { ...publicQueue(state), ...(can.includes(QUEUE_MOVES) ? { movable: true } : {}) }
    return can.includes(QUEUE_EDITS) ? q : { ...q, messages: q.messages.map((m) => ({ ...m, editable: false })) }
  }

  private snapshot(e: Entry, viewer: Viewer) {
    const frame = historyBudget(
      {
        ...(e.epoch && !e.older ? { historyEpoch: e.epoch } : {}),
        v: 1 as const,
        type: 'agent.snapshot' as const,
        hostId: e.hostId,
        sessionId: e.sessionId,
        ...(e.suggestion && e.readers.has(viewer) ? { promptSuggestion: e.suggestion } : {}),
        items: [...this.handoffs.markers(e.hostId, e.sessionId), ...e.items.values()],
        ...(e.control.state ? { stopping: e.control.state } : {}),
        ...(e.control.activeSend ? { sending: true } : {}),
        ...(e.turnId ? { turnId: e.turnId } : {}),
        ...(e.older ? { older: e.older } : {}),
        working: e.working,
        ...(e.startedAt ? { startedAt: e.startedAt } : {}),
        ...(e.queue ? { queue: this.queueOf(e.hostId, e.queue) } : {}),
      },
      e.epoch,
    )
    if (!e.older && frame.older) e.older = frame.older
    return frame
  }

  private drop(e: Entry): void {
    e.control.reset()
    e.gen++
    e.stream?.close()
    e.stream = undefined
    if (this.entries.get(key(e.hostId, e.sessionId)) === e) this.entries.delete(key(e.hostId, e.sessionId))
  }

  private async open(e: Entry): Promise<void> {
    const gen = ++e.gen
    const live = () => e.gen === gen && this.entries.get(key(e.hostId, e.sessionId)) === e
    try {
      const conn = this.opts.connection(e.hostId)
      // On older hosts a subscription does not start the session. Start it with hold first.
      if (!this.opts.capabilities(e.hostId).includes(INSTALLS_HOST))
        await this.opts.deps
          .holdAgentSession(conn, e.sessionId, this.opts.clientId)
          .catch((err) => this.opts.log(`agent hold failed: ${(err as Error).message}`))
      if (!live()) return
      const stream = await this.opts.deps.openAgentStream(
        conn,
        e.sessionId,
        {
          onPage: (p) => live() && this.onPage(e, p),
          onBatch: (b) => live() && this.onBatch(e, b),
          onEnd: (why) => {
            if (!live()) return
            if (e.control.closing) return
            e.control.reset()
            const reason = endReason(why)
            for (const v of e.viewers)
              v.send({ v: 1, type: 'agent.ended', hostId: e.hostId, sessionId: e.sessionId, reason })
            e.stream = undefined
            this.entries.delete(key(e.hostId, e.sessionId))
          },
        },
        e.suggesting,
      )
      if (live()) e.stream = stream
      else stream.close()
    } catch (err) {
      if (!live()) return
      e.control.reset()
      const reason = err instanceof Error ? err.message : String(err)
      for (const v of e.viewers) v.send({ v: 1, type: 'agent.ended', hostId: e.hostId, sessionId: e.sessionId, reason })
      this.entries.delete(key(e.hostId, e.sessionId))
    } finally {
      if (live()) e.opening = undefined
    }
  }

  private onPage(e: Entry, p: AgentPage): void {
    e.historyDetails = new Map()
    e.epoch = p.older?.epoch ?? p.epoch
    e.older = p.older
    e.items = new Map(p.items.map((i) => [i.id, i]))
    trimHistory(e)
    if (p.fence > e.fence) e.fence = p.fence
    if (p.working) e.control.started()
    e.working = p.working
    e.startedAt = p.working ? p.startedAt : undefined
    e.turnId = p.working ? p.turnId : undefined
    e.control.update(e.turnId, !p.working && !e.control.activeSend)
    if (p.queue) e.queue = p.queue
    this.recovery?.observe(e.hostId, e.sessionId, e.items, e.working, false)
    e.ready = true
    e.suggestion = undefined
    for (const v of e.viewers) v.send(this.snapshot(e, v))
  }

  private onBatch(e: Entry, b: AgentBatch): void {
    if (b.cleared) {
      e.historyDetails = new Map()
      e.items.clear()
      e.epoch = undefined
      e.older = undefined
    }
    const changed: AgentItem[] = []
    for (const item of b.items) {
      const old = e.items.get(item.id)
      if (old && old.revision > item.revision) continue
      e.historyDetails.delete(item.id)
      e.items.set(item.id, item)
      changed.push(item)
    }
    for (const id of b.removed) {
      e.historyDetails.delete(id)
      e.items.delete(id)
    }
    const finished = b.working === false && (e.working || !!e.control.state)
    updateTurn(e, b)
    const removed = [...b.removed]
    if (finished) removePending(e, removed)
    trimHistory(e)
    if (this.recovery) changed.push(...this.recovery.changed(e.hostId, e.sessionId, e.items, e.working, b))
    if (b.cleared) {
      e.suggestion = undefined
      for (const viewer of e.viewers) viewer.send(this.snapshot(e, viewer))
      return
    }
    const msg = {
      v: 1 as const,
      type: 'agent.items' as const,
      hostId: e.hostId,
      sessionId: e.sessionId,
      items: changed.filter((item) => e.items.get(item.id) === item),
      removed,
      ...(e.turnId ? { turnId: e.turnId } : {}),
      ...(e.startedAt ? { startedAt: e.startedAt } : {}),
      ...(b.working !== undefined ? { working: b.working } : {}),
      ...(b.contextPercent !== undefined ? { contextPercent: b.contextPercent } : {}),
      ...(b.queue ? { queue: this.queueOf(e.hostId, b.queue) } : {}),
    }
    const suggestion = nextSuggestion(e, b)
    for (const v of e.viewers)
      v.send(suggestion !== undefined && e.readers.has(v) ? { ...msg, promptSuggestion: suggestion } : msg)
  }
}
