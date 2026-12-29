import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { cleanChatTitle } from '@pitter/protocol'
import type { AgentImage, AgentItem, AgentServerMessage, AgentSummary, ClientMessage } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import type { LocalProvider, ProviderTurn } from './local-provider.js'
import { cleanupFiles, prepareFiles, type TakeFiles } from './local-session-files.js'
import { LocalHistory, type Session, type Receipt } from './local-session-history.js'

type Target = { hostId: string; sessionId: string }
type Command<T extends string> = Extract<ClientMessage, { type: T }>
type Create = Command<'agent.create'>
type Send = Command<'agent.send'>
type Event = Extract<AgentServerMessage, { type: 'agent.items' | 'agent.ended' }>
type Options = {
  store: Store
  providers: LocalProvider[]
  resolve: (hostId: string, worktreeId: string) => string | Promise<string>
}
type Approval = { item: AgentItem; resolve: (id: string) => void; reject: (error: Error) => void }
type Active = {
  controller: AbortController
  items: Map<string, AgentItem>
  approvals: Map<string, Approval>
  cleanup: () => void
}
const unavailable = 'This agent is not available on this device.'
const changed = 'This request has already ended or changed.'
const busy = 'Wait for the current reply or stop it before sending another message.'
const interrupted = 'The reply was interrupted. Check what changed before starting a new chat.'
const failed = 'The message could not be sent. Check your sign-in and try again.'
const hash = (values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
function ask(mode?: string) {
  if (mode !== undefined && mode !== 'ask')
    throw new Error('Auto-approval is not available on this device or account. Choose another permission.')
}

function request(m: Create | Send) {
  if (!m.reqId) return
  const create = m.type === 'agent.create'
  const key = 'local-chat.request.' + hash([m.hostId, m.type, create ? null : m.sessionId, m.reqId])
  const choices = create ? [m.agent, m.worktreeId, m.model, m.effort, m.memberId] : []
  return { key, digest: hash([m.text, m.files ?? [], ...choices]) }
}
function control(s: Session) {
  const { hostId, sessionId } = s.summary
  const working = s.phase === 'opening' || s.phase === 'sending' || s.phase === 'running'
  return { hostId, sessionId, working, ...(working ? { startedAt: s.startedAt, turnId: s.turnId ?? s.userId } : {}) }
}
function terminalItems(s: Session, items: AgentItem[], label: string, reason?: string) {
  const updates: AgentItem[] = []
  for (const item of items) {
    const revision = item.revision + 1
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

function opening(
  m: Create | Send,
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
    title: old?.summary.title ?? cleanChatTitle(m.text) ?? files.paths[0]?.name ?? agent,
    model,
    effort,
    lastMessage: m.text.slice(0, 512),
  }
  const s: Session = {
    summary,
    cwd,
    phase: 'opening',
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

export class LocalSessions {
  private readonly history: LocalHistory
  private readonly listeners = new Set<(e: Event) => void>()
  private readonly active = new Map<string, Active>()
  private disposed = false
  constructor(private readonly options: Options) {
    this.history = new LocalHistory(options.store)
    for (const s of this.history.sessions.values()) {
      if (control(s).working) {
        cleanupFiles(s.tempId)
        this.finish(s, this.history.items(s), 'failed', interrupted)
      }
    }
  }

  subscribe(fn: (event: Event) => void) {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  private emit(event: Event) {
    for (const fn of this.listeners) {
      try {
        fn(event)
      } catch {
        this.listeners.delete(fn)
      }
    }
  }

  private get({ hostId, sessionId }: Target) {
    const s = this.history.sessions.get(sessionId)
    if (this.disposed || !s || s.summary.hostId !== hostId || s.phase === 'closed')
      throw new Error('That chat is closed or does not exist.')
    return s
  }

  list(hostId: string): AgentSummary[] {
    return [...this.history.sessions.values()]
      .filter((s) => s.summary.hostId === hostId && s.phase !== 'closed')
      .map((s) => ({ ...s.summary }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async available() {
    const available = await Promise.all(
      this.options.providers.map(async (p) => ((await p.available().catch(() => false)) ? [p.id] : [])),
    )
    return available.flat()
  }

  snapshot(hostId: string, sessionId: string): Extract<AgentServerMessage, { type: 'agent.snapshot' }> {
    const s = this.get({ hostId, sessionId })
    return { v: 1, type: 'agent.snapshot', ...control(s), historyEpoch: sessionId, items: this.history.items(s) }
  }

  async image(hostId: string, sessionId: string, itemId: string, index: number): Promise<AgentImage> {
    const s = this.history.sessions.get(sessionId)
    if (!s || s.phase === 'closed' || s.summary.hostId !== hostId || !Number.isSafeInteger(index) || index < 0)
      return { ok: false }
    return this.history.image(sessionId, itemId, index)
  }

  async create(m: Create, take?: TakeFiles, text?: () => string) {
    ask(m.permissionMode)
    return this.submit(m, take, text)
  }
  async send(m: Send, take?: TakeFiles, text?: () => string) {
    await this.submit(m, take, text)
  }

  private replay(m: Create | Send, req?: ReturnType<typeof request>) {
    if (!req) return
    const old = this.history.receipt(req.key)
    if (!old) return
    if (old.digest !== req.digest) throw new Error(changed)
    const s = this.get({ hostId: m.hostId, sessionId: old.sessionId })
    if (s.phase === 'uncertain') throw new Error(interrupted)
    return old.sessionId
  }

  private async submit(m: Create | Send, take?: TakeFiles, text?: () => string) {
    const req = request(m)
    const prior = this.replay(m, req)
    if (prior) return prior
    const { agent, worktreeId } = m.type === 'agent.create' ? m : this.get(m).summary
    const provider = this.options.providers.find((p) => p.id === agent)
    if (!provider || !(await provider.available().catch(() => false))) throw new Error(unavailable)
    const cwd = await this.options.resolve(m.hostId, worktreeId)
    if (this.disposed || !isAbsolute(cwd)) throw new Error(unavailable)
    // The other socket may have submitted while availability or the root was being checked.
    const duplicate = this.replay(m, req)
    if (duplicate) return duplicate
    const old = m.type === 'agent.send' ? this.idle(m) : undefined
    if (old && old.cwd !== cwd) throw new Error(changed)
    const sessionId = old?.summary.sessionId ?? randomUUID()
    const prompt = text?.() ?? m.text
    const files = prepareFiles(take)
    const { s, user } = opening(m, old, sessionId, cwd, files)
    const active: Active = {
      controller: new AbortController(),
      items: new Map(),
      approvals: new Map(),
      cleanup: files.cleanup,
    }
    this.active.set(sessionId, active)
    try {
      this.update(s, [user], req && { ...req, sessionId }, files.images)
    } catch (error) {
      this.active.delete(sessionId)
      files.cleanup()
      throw error
    }
    void this.run(provider, active, s, prompt, files.paths).catch(() => {
      // A failed final checkpoint must never allow a second submission.
      console.error('[pitter] Could not finish saving the local chat.')
    })
    return sessionId
  }

  private idle(m: Target) {
    const s = this.get(m)
    if (s.phase === 'uncertain') throw new Error(interrupted)
    if (s.phase !== 'idle') throw new Error(busy)
    return s
  }

  private update(s: Session, items: AgentItem[], receipt?: Receipt, images?: AgentImage[]) {
    const { next, updates } = this.history.save(s, items, receipt, images)
    const active = this.active.get(s.summary.sessionId)
    for (const item of updates) active?.items.set(item.id, item)
    this.emit({ v: 1, type: 'agent.items', ...control(next), items: updates, removed: [] })
  }

  private async run(
    provider: LocalProvider,
    active: Active,
    initial: Session,
    text: string,
    files: ProviderTurn['files'],
  ) {
    const { sessionId, model, effort } = initial.summary
    const { signal } = active.controller
    const current = () => {
      if (this.active.get(sessionId) !== active || signal.aborted) throw new Error(changed)
      return this.get(initial.summary)
    }
    const running = () => {
      const s = current()
      if (s.phase !== 'running') throw new Error(changed)
      return s
    }
    let label = 'completed'
    let reason: string | undefined
    try {
      current()
      await provider.run({
        sessionId,
        model,
        effort,
        cwd: initial.cwd,
        text,
        files,
        signal,
        providerId: initial.providerId,
        connected: (providerId) => {
          const s = current()
          if (!providerId.trim() || (s.providerId && s.providerId !== providerId)) throw new Error(changed)
          if (s.phase !== 'opening') return
          if (
            !s.providerId &&
            [...this.history.sessions.values()].some(
              (other) =>
                other.summary.hostId === s.summary.hostId &&
                other.summary.agent === s.summary.agent &&
                other.providerId === providerId,
            )
          )
            throw new Error(changed)
          this.update({ ...s, providerId, phase: 'sending' }, [])
        },
        started: (turnId) => {
          const s = current()
          if (s.phase === 'running' && s.turnId === turnId) return
          if (s.phase !== 'sending' || !turnId.trim()) throw new Error(changed)
          const user = active.items.get(s.userId)!
          this.update({ ...s, turnId, phase: 'running' }, [{ ...user, turnId, revision: user.revision + 1 }])
        },
        item: (item) => this.item(running(), active, item),
        approve: (item) => this.ask(running(), active, item),
        usage: (usage) => this.update({ ...running(), usage }, []),
      })
      if (this.get(initial.summary).phase !== 'running' || active.approvals.size) throw new Error(changed)
    } catch (error) {
      if (this.active.get(sessionId) !== active) return
      const s = this.get(initial.summary)
      if (signal.aborted && (s.phase === 'opening' || (error instanceof Error && error.name === 'AbortError')))
        label = 'interrupted'
      else {
        label = 'failed'
        reason = s.phase === 'opening' ? failed : interrupted
      }
    } finally {
      active.cleanup()
    }
    if (this.active.get(sessionId) !== active) return
    this.active.delete(sessionId)
    this.rejectPending(active)
    this.finish(this.get(initial.summary), [...active.items.values()], label, reason)
  }

  private finish(s: Session, items: AgentItem[], label: string, reason?: string) {
    this.update(
      {
        ...s,
        tempId: undefined,
        phase: reason === interrupted ? 'uncertain' : 'idle',
        summary: { ...s.summary, status: 'idle' },
      },
      terminalItems(s, items, label, reason),
    )
  }

  private item(s: Session, active: Active, item: AgentItem) {
    if (item.kind === 'user' || item.kind === 'turn' || item.kind === 'approval' || item.approval || item.ask)
      throw new Error(changed)
    const id = s.userId + ':' + item.id
    const old = active.items.get(id)
    if (old && old.revision >= item.revision) return
    if (old && old.kind !== item.kind) throw new Error(changed)
    const summary =
      item.kind === 'assistant' && item.text ? { ...s.summary, lastMessage: item.text.slice(0, 512) } : s.summary
    this.update({ ...s, summary }, [{ ...item, id, sequence: old?.sequence, turnId: s.turnId }])
  }

  private ask(s: Session, active: Active, input: AgentItem) {
    const id = s.userId + ':' + input.id
    if (input.kind !== 'approval' || input.approval?.state !== 'pending' || active.items.has(id))
      throw new Error(changed)
    const options = input.approval.options.filter((o) => o.intent === 'allow_once' || o.intent === 'reject_once')
    if (!options.some((o) => o.intent === 'reject_once') || new Set(options.map((o) => o.id)).size !== options.length)
      throw new Error(changed)
    const item = { ...input, approval: { ...input.approval, options }, id, sequence: undefined, turnId: s.turnId }
    return new Promise<string>((resolve, reject) => {
      active.approvals.set(id, { item, resolve, reject })
      this.update({ ...s, summary: { ...s.summary, status: 'attention' } }, [item])
    })
  }

  approve(m: Command<'agent.approve'>) {
    const s = this.get(m)
    const active = this.active.get(m.sessionId)
    const pending = active?.approvals.get(m.itemId)
    const item = active?.items.get(m.itemId)
    const option = pending?.item.approval?.options.find((o) => o.id === m.optionId)
    if (
      !active ||
      active.controller.signal.aborted ||
      !pending ||
      !item?.approval ||
      item.revision !== m.revision ||
      !option
    )
      throw new Error(changed)
    active.approvals.delete(m.itemId)
    try {
      const resolved: AgentItem = {
        ...item,
        revision: item.revision + 1,
        approval: { ...item.approval, state: 'resolved', selected: m.optionId },
      }
      this.update({ ...s, summary: { ...s.summary, status: active.approvals.size ? 'attention' : 'working' } }, [
        resolved,
      ])
      pending.resolve(m.optionId)
    } catch (error) {
      pending.reject(new Error(changed))
      throw error
    }
  }

  private rejectPending(active: Active) {
    for (const pending of active.approvals.values()) pending.reject(new Error(changed))
    active.approvals.clear()
  }

  stop(m: Command<'agent.stop'>) {
    const s = this.get(m)
    const active = this.active.get(m.sessionId)
    if (!active || active.controller.signal.aborted || (m.turnId && m.turnId !== control(s).turnId))
      throw new Error('This turn has already ended.')
    active.controller.abort()
    this.rejectPending(active)
  }

  setOption(m: Command<'agent.setOption'>) {
    const s = this.idle(m)
    if (m.key === 'permissionMode') return ask(m.value)
    this.update({ ...s, summary: { ...s.summary, [m.key]: m.value } }, [])
  }

  close(m: Command<'agent.close'>) {
    const s = this.get(m)
    if (control(s).working) throw new Error(busy)
    this.history.save({ ...s, phase: 'closed' }, [])
    this.emit({
      v: 1,
      type: 'agent.ended',
      hostId: m.hostId,
      sessionId: m.sessionId,
      reason: 'That chat is closed or does not exist.',
    })
  }

  dispose() {
    this.disposed = true
    this.listeners.clear()
    for (const active of this.active.values()) {
      active.controller.abort()
      this.rejectPending(active)
      active.cleanup()
    }
    this.active.clear()
  }
}
