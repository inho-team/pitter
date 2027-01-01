import { bindApproval } from '../shared/send-budget.js'
import { codexChatPicks } from './codex-chat-picks.js'
import * as profiles from './local-profile-provider.js'
import { profileHome } from '../hosts/local-profile-files.js'
import { LocalTerminalAccess, type TerminalBusy } from './local-terminal-access.js'
import { storedVisual, publishVisuals } from './local-visuals.js'
import { forgetMcp } from '../hosts/mcp-sessions.js'
import { ActiveTurn, type TurnCheckpoint } from './local-turn.js'
import { UsageRecovery } from './usage-recovery.js'
import { disposeMcp } from '../hosts/local-mcp.js'
import { runWithMcp } from './mcp-bridge.js'
import { localQuotas, recordQuota, QuotaReached } from '../hosts/local-quota.js'
import { savedLaunch } from '../hosts/local-launch.js'
import { automationInput, automationChat, automationRequest, request, waitForAutomation } from './local-automation.js'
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
import { requireAskMode, type LocalProvider } from './local-provider.js'
import { cleanupFiles, prepareFiles, type TakeFiles } from './local-session-files.js'
import { control, opening, terminalItems, LocalHistory, type Session, type Receipt } from './local-session-history.js'
import { editQueue, enqueue, publicQueue, takeQueued } from './local-queue.js'

type Target = { hostId: string; sessionId: string }
type Command<T extends string> = Extract<ClientMessage, { type: T }>
type Create = Command<'agent.create'>
type Send = Command<'agent.send'>
type Event = Extract<AgentServerMessage, { type: 'agent.items' | 'agent.ended' }>
type Options = {
  dataDir?: string
  providerBusy?: TerminalBusy
  checkpoint?: TurnCheckpoint
  onQuota?: (host: string, readings: ReturnType<typeof localQuotas>) => void
  store: Store
  providers: LocalProvider[]
  resolve: (hostId: string, worktreeId: string) => string | Promise<string>
}
const changed = 'This request has already ended or changed.'
const busy = 'Wait for the current reply or stop it before sending another message.'
const interrupted = 'The reply was interrupted. Check what changed before starting a new chat.'
const failed = 'The message could not be sent. Check your sign-in and try again.'
export class LocalSessions {
  private readonly catalog: profiles.LocalCatalog
  available = (includeDisabled = false) => this.catalog.available(includeDisabled)
  models = (agent: string) => this.catalog.models(agent)
  codexPicks = () => codexChatPicks(this.options.store, () => this.models('codex'))
  readonly recovery: UsageRecovery
  readonly terminal: LocalTerminalAccess
  providerBusy = (host: string, agent: string, id: string) => this.terminal.providerBusy(host, agent, id)
  private readonly history: LocalHistory
  private readonly listeners = new Set<(e: Event) => void>()
  private readonly active = new Map<string, ActiveTurn>()
  private disposed = false
  constructor(private readonly options: Options) {
    this.catalog = new profiles.LocalCatalog(options)
    this.history = new LocalHistory(options.store)
    this.terminal = new LocalTerminalAccess(options, this.history.sessions, this.catalog, (m) => this.idle(m))
    this.recovery = new UsageRecovery({
      store: options.store,
      providers: options.providers,
      dataDir: options.dataDir,
      sessions: this.history.sessions,
      cancel: (s) => this.update({ ...s, limit: undefined }, []),
      send: (m, guard) => this.send(m, undefined, guard),
    })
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

  fleetSession(target: Target) {
    const s = this.get(target)
    if (s.phase === 'uncertain' || s.summary.hidden || s.summary.status === 'unknown') return
    const busy = s.phase !== 'idle' || s.summary.status !== 'idle' || !!s.queue?.messages.length
    return { worktreeId: s.summary.worktreeId, busy }
  }

  directTurn({ hostId, sessionId }: Target) {
    const s = this.history.sessions.get(sessionId)
    return s?.summary.hostId === hostId && s.directTurn === true
  }

  list(hostId: string): AgentSummary[] {
    return this.history.list(hostId)
  }

  // A prompt keeps its identity while the provider assigns its own turn id.
  state(hostId: string, sessionId: string) {
    const s = this.get({ hostId, sessionId })
    const { working } = control(s)
    return { working, ...(working ? { turnId: s.userId } : {}) }
  }

  providerId(hostId: string, sessionId: string) {
    return this.get({ hostId, sessionId }).providerId
  }

  snapshot(hostId: string, sessionId: string): Extract<AgentServerMessage, { type: 'agent.snapshot' }> {
    const stopping = this.active.get(sessionId)?.stopping
    return { ...this.history.snapshot(this.get({ hostId, sessionId })), ...(stopping ? { stopping } : {}) }
  }

  visual(hostId: string, sessionId: string, file: string) {
    const s = this.history.sessions.get(sessionId)
    if (this.disposed || !s || s.phase === 'closed' || s.summary.hostId !== hostId)
      return { ok: false, reason: 'missing' } as const
    return storedVisual(this.options.store, sessionId, file)
  }

  async image(hostId: string, sessionId: string, itemId: string, index: number) {
    return this.history.image(hostId, sessionId, itemId, index)
  }

  admitted(m: Create | Send) {
    if (m.type === 'agent.create') requireAskMode(m.permissionMode)
    return this.replay(m, request(m))
  }

  async ensureAutomation(m: AutomationChat) {
    requireAskMode(m.permissionMode)
    const prior = this.history.sessions.has(m.sessionId) ? this.get(m) : undefined
    if (prior && prior.summary.agent !== m.agent) throw new Error(changed)
    const { cwd, profile } = await this.ready(m, prior)
    const existing = this.history.sessions.has(m.sessionId) ? this.get(m) : undefined
    const session = automationChat(m, cwd, existing)
    if (!existing) this.update({ ...session, profile }, [])
    return { ...this.get(m).summary }
  }

  stopAutomation(m: AutomationMessage) {
    const s = this.get(m)
    const request = automationRequest(m)
    if (
      !s.automation ||
      request.key !== s.automation ||
      this.history.receipt(request.key)?.digest !== request.digest ||
      s.summary.status !== 'working' ||
      this.active.get(m.sessionId)?.pending
    )
      throw new Error(changed)
    this.stop({ v: 1, type: 'agent.stop', hostId: m.hostId, sessionId: m.sessionId, turnId: control(s).turnId })
  }

  async submitAutomation(m: AutomationMessage, guard?: () => void) {
    const req = automationRequest(m)
    const { sessionId } = m
    const { send, prepare } = automationInput(m, guard, bindApproval(m, req.key))
    await this.submit(send, undefined, prepare, req)
    return { sessionId, status: this.history.receipt(req.key)!.admission! }
  }

  async waitAutomation(m: AutomationWait) {
    if (this.disposed) throw new Error(changed)
    return waitForAutomation(this.history, m)
  }

  async create(m: Create, take?: TakeFiles, text?: () => string, original = m, directTurn = false) {
    requireAskMode(m.permissionMode)
    const defaults = savedLaunch(this.options.store).agents.find((a) => a.id === m.agent)
    const req = request(original)
    if (!defaults) return this.submit(m, take, text, req, directTurn)
    const prior = this.replay(m, req)
    if (prior) return prior
    if (!defaults.enabled) throw new Error(profiles.unavailable)
    const model = m.model ?? defaults.model ?? undefined
    const effort = m.effort ?? (model === (defaults.model ?? undefined) ? (defaults.effort ?? undefined) : undefined)
    return this.submit({ ...m, model, effort }, take, text, req, directTurn)
  }
  async send(m: Send, take?: TakeFiles, text?: () => string, directTurn = false) {
    await this.submit(m, take, text, request(m), directTurn)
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

  private async submit(m: Create | Send, take?: TakeFiles, text?: () => string, req = request(m), directTurn = false) {
    const prior = this.replay(m, req)
    if (prior) return prior
    if (m.type === 'agent.send' && this.enqueueIfBusy(m, req, text, directTurn)) return m.sessionId
    const previous = m.type === 'agent.send' ? this.get(m) : undefined
    const ready = await this.ready(m.type === 'agent.create' ? m : previous!.summary, previous)
    if (m.type === 'agent.send') await this.terminal.writable(this.get(m))
    // Another socket may have submitted while availability or the root was being checked.
    const duplicate = this.replay(m, req)
    if (duplicate) return duplicate
    if (m.type === 'agent.send' && this.enqueueIfBusy(m, req, text, directTurn)) return m.sessionId
    const old = m.type === 'agent.send' ? this.idle(m) : undefined
    if (old && old.cwd !== ready.cwd) throw new Error(changed)
    return this.start(ready, m, old, text?.() ?? m.text, take, req, { directTurn })
  }

  private async ready(choice: profiles.ProjectChoice, old?: Session) {
    const { provider, profile } = await profiles.readyProvider(this.options, choice, old)
    const cwd = await this.options.resolve(choice.hostId, choice.worktreeId)
    if (this.disposed || !isAbsolute(cwd)) throw new Error(profiles.unavailable)
    profiles.confirmProfile(this.options, provider.id, profile, old)
    return { provider, cwd, profile }
  }

  private enqueueIfBusy(m: Send, req: ReturnType<typeof request>, text?: () => string, directTurn = false) {
    this.history.handoffs.writable(m.hostId, m.sessionId)
    const s = this.get(m)
    if (s.phase === 'uncertain') throw new Error(interrupted)
    if (s.limit && m.reqId !== 'recovery:' + s.userId) this.update({ ...s, limit: undefined }, [])
    if (s.phase === 'idle' && (!s.queue?.messages.length || m.immediate)) return false
    if (m.immediate) throw new Error(busy)
    if (m.files?.length) throw new Error('Wait for the current reply before sending files.')
    const queue = enqueue(s.queue, m.text, text ?? (() => m.text), req?.admission ? req.key : undefined, directTurn)
    this.update({ ...s, queue }, [], req && { ...req, sessionId: m.sessionId, admission: req.admission && 'queued' })
    return true
  }

  async changeQueue(m: Target & { action: QueueAction }, decorate: (text: string) => string) {
    this.history.handoffs.writable(m.hostId, m.sessionId)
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
    const ready = await this.ready(previous.summary, previous)
    await this.terminal.writable(previous)
    // Re-read after both checks so edits, moves and removals win until the opening checkpoint.
    const s = this.idle(previous.summary)
    if (s.userId !== previous.userId || s.cwd !== ready.cwd) throw new Error(changed)
    const { message, queue, send } = takeQueued(s, selected)
    this.start(ready, send, { ...s, queue }, message.prompt, undefined, undefined, message)
  }

  private start(
    { provider, cwd, profile }: Awaited<ReturnType<LocalSessions['ready']>>,
    m: Create | Send,
    old: Session | undefined,
    prompt: string,
    take?: TakeFiles,
    req?: ReturnType<typeof request>,
    origin: { automation?: string; directTurn?: boolean } = {},
  ) {
    const sessionId = old?.summary.sessionId ?? randomUUID()
    const files = prepareFiles(take)
    const { s, user } = opening(m, old, sessionId, cwd, files)
    s.profile = profile
    s.automation = origin.automation ?? (req?.admission ? req.key : undefined)
    s.directTurn = s.continuation ? old?.directTurn : origin.directTurn
    const current = () => this.history.sessions.get(sessionId)!
    const active = new ActiveTurn(files.cleanup, (session, items) => this.update(session, items), current)
    this.active.set(sessionId, active)
    try {
      const handoff = m.type === 'agent.create' ? m.handoff : undefined
      this.update(s, [user], req && { ...req, sessionId }, files.images, handoff)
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
    this.history.handoffs.writable(m.hostId, m.sessionId)
    const s = this.get(m)
    if (s.phase === 'uncertain') throw new Error(interrupted)
    if (s.phase !== 'idle') throw new Error(busy)
    return s
  }

  private update(
    s: Session,
    items: AgentItem[],
    receipt?: Receipt,
    images?: AgentImage[],
    handoff?: Create['handoff'],
  ) {
    const { next, updates, queueChanged, link } = this.history.save(s, items, receipt, images, handoff)
    if (link) this.emit(link)
    const queue = queueChanged ? { queue: publicQueue(s.queue) } : {}
    const active = this.active.get(s.summary.sessionId)
    for (const item of updates) active?.items.set(item.id, item)
    const stopping = active?.stopping ?? null
    this.emit({ v: 1, type: 'agent.items', ...control(next), stopping, ...queue, items: updates, removed: [] })
  }

  private async run(
    provider: LocalProvider,
    active: ActiveTurn,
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
    let reason: string | QuotaReached | undefined
    try {
      current()
      const dispatch = (text: string) => {
        current()
        return runWithMcp(this.options.store, initial.summary.worktreeId, provider, {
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
          forceSignal: active.forceController.signal,
          providerId: initial.providerId,
          connected: (providerId) => active.connected(current(), providerId, this.history.sessions),
          started: (turnId) => active.started(current(), turnId),
          item: (item) => active.item(running(), item),
          question: (id, questions) => active.question(running(), id, questions),
          approve: (item) => active.ask(running(), item),
          quota: (windows) => {
            const { agent, hostId } = current().summary
            active.quota = windows
            recordQuota(this.options.store, agent, windows, initial.profile)
            this.options.onQuota?.(hostId, localQuotas(this.options.store))
          },
          usage: (usage) => this.update({ ...running(), usage }, []),
        })
      }
      const { hostId, worktreeId } = initial.summary
      if (this.options.checkpoint)
        await this.options.checkpoint({ hostId, worktreeId, sessionId, turnId: initial.userId }, text, dispatch)
      else await dispatch(text)
      active.flush()
      if (this.get(initial.summary).phase !== 'running' || active.pending) throw new Error(changed)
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
        reason =
          error instanceof QuotaReached && !signal.aborted && s.phase === 'running'
            ? error
            : s.phase === 'opening'
              ? failed
              : interrupted
      }
    } finally {
      active.cleanup()
    }
    if (this.active.get(sessionId) !== active) return
    this.active.delete(sessionId)
    active.rejectPending()
    const s = this.get(initial.summary)
    this.finish(s, [...active.items.values()], label, reason, active.quota)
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

  private finish(
    s: Session,
    items: AgentItem[],
    label: string,
    reason?: string | QuotaReached,
    quota: ActiveTurn['quota'] = [],
  ) {
    const updates = terminalItems(s, items, label, reason instanceof QuotaReached ? reason.message : reason)
    const limit = reason instanceof QuotaReached ? this.recovery.capture(s, items, updates.at(-1)!, quota) : undefined
    this.update(
      {
        ...s,
        limit,
        queue: label !== 'completed' && s.queue?.messages.length ? { ...s.queue, paused: true } : s.queue,
        automation: undefined,
        tempId: undefined,
        phase: reason === interrupted ? 'uncertain' : 'idle',
        summary: { ...s.summary, status: 'idle' },
      },
      updates,
      this.history.terminalReceipt(s, items, label, reason === interrupted),
    )
  }

  answer(m: Command<'agent.answer'>) {
    const active = this.active.get(m.sessionId)
    if (!active) throw new Error(changed)
    active.answer(this.get(m), m)
  }
  approve(m: Command<'agent.approve'>) {
    const active = this.active.get(m.sessionId)
    if (!active) throw new Error(changed)
    active.approve(this.get(m), m)
  }

  stop(m: Command<'agent.stop'>) {
    const s = this.get(m)
    const active = this.active.get(m.sessionId)
    if (!active && s.limit && (!m.turnId || m.turnId === s.turnId)) return this.update({ ...s, limit: undefined }, [])
    if (!active || active.controller.signal.aborted || (m.turnId && m.turnId !== control(s).turnId))
      throw new Error('This turn has already ended.')
    const { hostId, sessionId } = m
    active.interrupt(() => {
      if (this.active.get(sessionId) === active)
        this.emit({ v: 1, type: 'agent.items', hostId, sessionId, stopping: active.stopping, items: [], removed: [] })
    })
  }

  forceStop(m: Command<'agent.forceStop'>) {
    const s = this.get(m)
    const active = this.active.get(m.sessionId)
    if (!active) throw new Error(changed)
    active.force(m.stopId)
    this.active.delete(m.sessionId)
    active.cleanup()
    this.finish(s, [...active.items.values()], 'failed', interrupted)
    this.emit({ v: 1, type: 'agent.ended', hostId: m.hostId, sessionId: m.sessionId, reason: 'forced' })
  }

  setOption(m: Command<'agent.setOption'>) {
    const s = this.idle(m)
    if (m.key === 'permissionMode') return requireAskMode(m.value)
    const summary =
      m.key === 'model' ? { ...s.summary, model: m.value, effort: undefined } : { ...s.summary, effort: m.value }
    return profiles.validateModel(this.options, summary, s).then(() => {
      if (this.idle(m) !== s) throw new Error(changed)
      this.update({ ...s, summary, limit: undefined }, [])
    })
  }

  close(m: Command<'agent.close'>) {
    const s = this.get(m)
    if (control(s).working) throw new Error(busy)
    this.history.save({ ...s, limit: undefined, queue: undefined, phase: 'closed' }, [])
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
      active.rejectPending()
      active.cleanup()
    }
    this.active.clear()
  }
}
