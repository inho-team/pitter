import * as profiles from './local-profile-provider.js'
import { profileHome } from '../hosts/local-profile-files.js'
import { publishVisuals } from './local-visuals.js'
import { forgetMcp } from '../hosts/mcp-sessions.js'
import { disposeMcp } from '../hosts/local-mcp.js'
import { runWithMcp } from './mcp-bridge.js'
import { localQuotas, recordQuota, QuotaReached } from '../hosts/local-quota.js'
import { savedLaunch } from '../hosts/local-launch.js'
import { automationChat, automationRequest, request, waitForAutomation } from './local-automation.js'
import type { AutomationChat, AutomationMessage, AutomationWait } from '../hosts/local-session-port.js'
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type {
  AgentImage,
  AgentItem,
  AgentServerMessage,
  AgentSummary,
  ClientMessage,
  QueueAction,
} from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import type { LocalProvider } from './local-provider.js'
import { cleanupFiles, prepareFiles, type TakeFiles } from './local-session-files.js'
import { control, opening, terminalItems, LocalHistory, type Session, type Receipt } from './local-session-history.js'
import { editQueue, enqueue, publicQueue } from './local-queue.js'

type Target = { hostId: string; sessionId: string }
type Command<T extends string> = Extract<ClientMessage, { type: T }>
type Create = Command<'agent.create'>
type Send = Command<'agent.send'>
type Event = Extract<AgentServerMessage, { type: 'agent.items' | 'agent.ended' }>
type Options = {
  dataDir?: string
  onQuota?: (host: string, readings: ReturnType<typeof localQuotas>) => void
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
const changed = 'This request has already ended or changed.'
const busy = 'Wait for the current reply or stop it before sending another message.'
const interrupted = 'The reply was interrupted. Check what changed before starting a new chat.'
const failed = 'The message could not be sent. Check your sign-in and try again.'
function ask(mode?: string) {
  if (mode !== undefined && mode !== 'ask')
    throw new Error('Auto-approval is not available on this device or account. Choose another permission.')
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
      } else if (s.phase === 'idle' && s.queue?.messages.length && !s.queue.paused) {
        this.update({ ...s, queue: { ...s.queue, paused: true } }, [])
      }
    }
  }

  meter(...args: Parameters<LocalHistory['meter']>) {
    this.history.meter(...args)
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
    return this.history.list(hostId)
  }

  available(includeDisabled = false) {
    return profiles.availableProviders(this.options, includeDisabled)
  }

  // A prompt keeps its identity while the provider assigns its own turn id.
  state(hostId: string, sessionId: string) {
    const s = this.get({ hostId, sessionId })
    const { working } = control(s)
    return { working, fence: 0, ...(working ? { turnId: s.userId } : {}) }
  }

  snapshot(hostId: string, sessionId: string): Extract<AgentServerMessage, { type: 'agent.snapshot' }> {
    const s = this.get({ hostId, sessionId })
    return {
      v: 1,
      type: 'agent.snapshot',
      ...control(s),
      queue: publicQueue(s.queue),
      historyEpoch: sessionId,
      items: this.history.items(s),
    }
  }

  visual(hostId: string, sessionId: string, file: string) {
    return this.disposed ? ({ ok: false, reason: 'missing' } as const) : this.history.visual(hostId, sessionId, file)
  }

  async image(hostId: string, sessionId: string, itemId: string, index: number): Promise<AgentImage> {
    return this.disposed ? { ok: false } : this.history.image(hostId, sessionId, itemId, index)
  }

  admitted(m: Create | Send) {
    if (m.type === 'agent.create') ask(m.permissionMode)
    return this.replay(m, request(m))
  }

  async ensureAutomation(m: AutomationChat) {
    ask(m.permissionMode)
    const prior = this.history.sessions.has(m.sessionId) ? this.get(m) : undefined
    if (prior && prior.summary.agent !== m.agent) throw new Error(changed)
    const { cwd, profile } = await this.ready(m, prior)
    const existing = this.history.sessions.has(m.sessionId) ? this.get(m) : undefined
    const session = automationChat(m, cwd, existing)
    if (!existing) this.update({ ...session, profile }, [])
    return { ...this.get(m).summary }
  }

  async submitAutomation(m: AutomationMessage) {
    const req = automationRequest(m)
    const { hostId, sessionId, text } = m
    await this.submit({ v: 1, type: 'agent.send', hostId, sessionId, text }, undefined, undefined, req)
    return { sessionId, status: this.history.receipt(req.key)!.admission! }
  }

  async waitAutomation(m: AutomationWait) {
    if (this.disposed) throw new Error(changed)
    return waitForAutomation(this.history, m)
  }

  async create(m: Create, take?: TakeFiles, text?: () => string) {
    ask(m.permissionMode)
    const defaults = savedLaunch(this.options.store).agents.find((a) => a.id === m.agent)
    if (!defaults) return this.submit(m, take, text)
    const req = request(m)
    const prior = this.replay(m, req)
    if (prior) return prior
    if (!defaults.enabled) throw new Error(profiles.unavailable)
    const model = m.model ?? defaults.model ?? undefined
    const effort = m.effort ?? (model === (defaults.model ?? undefined) ? (defaults.effort ?? undefined) : undefined)
    return this.submit({ ...m, model, effort }, take, text, req)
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
    if (s.phase === 'uncertain' && !old.admission) throw new Error(interrupted)
    return old.sessionId
  }

  private async submit(m: Create | Send, take?: TakeFiles, text?: () => string, req = request(m)) {
    const prior = this.replay(m, req)
    if (prior) return prior
    if (m.type === 'agent.send' && this.enqueueIfBusy(m, req, text)) return m.sessionId
    const previous = m.type === 'agent.send' ? this.get(m) : undefined
    const ready = await this.ready(m.type === 'agent.create' ? m : previous!.summary, previous)
    // Another socket may have submitted while availability or the root was being checked.
    const duplicate = this.replay(m, req)
    if (duplicate) return duplicate
    if (m.type === 'agent.send' && this.enqueueIfBusy(m, req, text)) return m.sessionId
    const old = m.type === 'agent.send' ? this.idle(m) : undefined
    if (old && old.cwd !== ready.cwd) throw new Error(changed)
    return this.start(ready, m, old, text?.() ?? m.text, take, req)
  }

  private async ready(
    choice: Pick<AgentSummary, 'hostId' | 'agent' | 'worktreeId' | 'model' | 'effort'>,
    old?: Session,
  ) {
    const { provider, profile } = await profiles.readyProvider(this.options, choice, old)
    const cwd = await this.options.resolve(choice.hostId, choice.worktreeId)
    if (this.disposed || !isAbsolute(cwd)) throw new Error(profiles.unavailable)
    profiles.confirmProfile(this.options, provider.id, profile, old)
    return { provider, cwd, profile }
  }

  private enqueueIfBusy(m: Send, req: ReturnType<typeof request>, text?: () => string) {
    const s = this.get(m)
    if (s.phase === 'uncertain') throw new Error(interrupted)
    if (s.phase === 'idle' && (!s.queue?.messages.length || m.immediate)) return false
    if (m.immediate) throw new Error(busy)
    if (m.files?.length) throw new Error('Wait for the current reply before sending files.')
    const queue = enqueue(s.queue, m.text, text ?? (() => m.text), req?.admission ? req.key : undefined)
    this.update({ ...s, queue }, [], req && { ...req, sessionId: m.sessionId, admission: req.admission && 'queued' })
    return true
  }

  async changeQueue(m: Target & { action: QueueAction }, decorate: (text: string) => string) {
    const { action } = m
    const s = this.get(m)
    if (action.op === 'resume' || action.op === 'send') {
      this.idle(m)
      if (!s.queue?.messages.length || (action.op === 'resume' && !s.queue.paused)) throw new Error(changed)
      return this.dispatch(s, action.op === 'send' ? action.messageId : undefined)
    }
    this.update({ ...s, queue: editQueue(s.queue, action, decorate) }, [])
  }

  private async dispatch(previous: Session, selected?: string) {
    const { hostId, sessionId } = previous.summary
    const ready = await this.ready(previous.summary, previous)
    // Re-read after both checks so edits, moves and removals win until the opening checkpoint.
    const s = this.idle(previous.summary)
    if (s.userId !== previous.userId || s.cwd !== ready.cwd) throw new Error(changed)
    const message = selected ? s.queue?.messages.find((m) => m.id === selected) : s.queue?.messages[0]
    if (!message || !s.queue) throw new Error(changed)
    const messages = s.queue.messages.filter((m) => m.id !== message.id)
    const queue = { messages, paused: !!selected && s.queue.paused && messages.length > 0 }
    const send: Send = { v: 1, type: 'agent.send', hostId, sessionId, text: message.text }
    this.start(ready, send, { ...s, queue }, message.prompt, undefined, undefined, message.automation)
  }

  private start(
    { provider, cwd, profile }: Awaited<ReturnType<LocalSessions['ready']>>,
    m: Create | Send,
    old: Session | undefined,
    prompt: string,
    take?: TakeFiles,
    req?: ReturnType<typeof request>,
    automation = req?.admission ? req.key : undefined,
  ) {
    const sessionId = old?.summary.sessionId ?? randomUUID()
    const files = prepareFiles(take)
    const { s, user } = opening(m, old, sessionId, cwd, files)
    s.profile = profile
    s.automation = automation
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
    void this.run(provider, active, s, prompt, files).catch(() => {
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
    const { next, updates, queueChanged } = this.history.save(s, items, receipt, images)
    const queue = queueChanged ? { queue: publicQueue(s.queue) } : {}
    const active = this.active.get(s.summary.sessionId)
    for (const item of updates) active?.items.set(item.id, item)
    this.emit({ v: 1, type: 'agent.items', ...control(next), ...queue, items: updates, removed: [] })
  }

  private async run(
    provider: LocalProvider,
    active: Active,
    initial: Session,
    text: string,
    files: ReturnType<typeof prepareFiles>,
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
      await runWithMcp(this.options.store, initial.summary.worktreeId, provider, {
        dataDir: this.options.dataDir,
        profile: profileHome(this.options.dataDir, provider.id, initial.profile),
        sessionId,
        model,
        effort,
        cwd: initial.cwd,
        text,
        files: files.paths,
        visualDir: files.visuals.path,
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
        quota: (windows) => {
          const { agent, hostId } = current().summary
          recordQuota(this.options.store, agent, windows)
          this.options.onQuota?.(hostId, localQuotas(this.options.store))
        },
        usage: (usage) => this.update({ ...running(), usage }, []),
      })
      if (this.get(initial.summary).phase !== 'running' || active.approvals.size) throw new Error(changed)
      if (signal.aborted) label = 'interrupted'
      else {
        const visuals = publishVisuals(this.options.store, sessionId, files.visuals, active.items.values())
        if (visuals.length) this.update(running(), visuals)
      }
    } catch (error) {
      if (this.active.get(sessionId) !== active) return
      const s = this.get(initial.summary)
      if (signal.aborted && (s.phase === 'opening' || (error instanceof Error && error.name === 'AbortError')))
        label = 'interrupted'
      else {
        label = 'failed'
        reason = error instanceof QuotaReached ? error.message : s.phase === 'opening' ? failed : interrupted
      }
    } finally {
      active.cleanup()
    }
    if (this.active.get(sessionId) !== active) return
    this.active.delete(sessionId)
    this.rejectPending(active)
    const s = this.get(initial.summary)
    this.finish(s, [...active.items.values()], label, reason)
    if (label === 'completed') await this.advance(s)
  }

  private async advance(s: Session) {
    if (s.queue?.messages.length && !s.queue.paused) {
      try {
        await this.dispatch(s)
      } catch {
        const current = this.history.sessions.get(s.summary.sessionId)
        if (
          !this.disposed &&
          current?.phase === 'idle' &&
          current.userId === s.userId &&
          current.queue?.messages.length
        )
          this.update({ ...current, queue: { ...current.queue, paused: true } }, [])
      }
    }
  }

  private finish(s: Session, items: AgentItem[], label: string, reason?: string) {
    this.update(
      {
        ...s,
        queue: label !== 'completed' && s.queue?.messages.length ? { ...s.queue, paused: true } : s.queue,
        automation: undefined,
        tempId: undefined,
        phase: reason === interrupted ? 'uncertain' : 'idle',
        summary: { ...s.summary, status: 'idle' },
      },
      terminalItems(s, items, label, reason),
      this.history.terminalReceipt(s, items, label, reason === interrupted),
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

  models(agent: string) {
    return profiles.providerModels(this.options, agent)
  }

  setOption(m: Command<'agent.setOption'>) {
    const s = this.idle(m)
    if (m.key === 'permissionMode') return ask(m.value)
    const summary =
      m.key === 'model' ? { ...s.summary, model: m.value, effort: undefined } : { ...s.summary, effort: m.value }
    return profiles.validateModel(this.options, summary, s).then(() => {
      if (this.idle(m) !== s) throw new Error(changed)
      this.update({ ...s, summary }, [])
    })
  }

  close(m: Command<'agent.close'>) {
    const s = this.get(m)
    if (control(s).working) throw new Error(busy)
    this.history.save({ ...s, queue: undefined, phase: 'closed' }, [])
    forgetMcp(this.options.store, m.sessionId)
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
    disposeMcp(this.options.store)
    this.history.cancelWaits()
    this.listeners.clear()
    for (const active of this.active.values()) {
      active.controller.abort()
      this.rejectPending(active)
      active.cleanup()
    }
    this.active.clear()
  }
}
