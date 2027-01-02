import { ActivityLog } from './activity.js'
import { AlertProjects, sessionContext } from './alert-context.js'
import { cleanAlert, maskPreview } from './push-content.js'
import { reviewKey } from '../shared/review-key.js'
import {
  alertAllowed,
  alertText,
  alertTarget,
  type AlertContext,
  type AlertTarget,
  type AgentSummary,
  type AgentItem,
  type TreeRepo,
  type Alert,
  type BrowserSpaceView,
  type ComputerAsk,
  type EngineUsage,
  type PitterSettings,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import { Attention, Cooldown, type Accept, type SessionState } from './attention.js'
import type { Store } from '../storage/store.js'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'

export type DesktopAlert = { title: string; body: string; tag: string; sessionAlert?: boolean; target?: AlertTarget }

type OutgoingAlert = Alert & { notificationId?: string }

export type AlerterOptions = {
  directTurn?(s: AgentSummary): boolean
  tail?(s: AgentSummary): Promise<AgentItem[]>
  assistant?(s: AgentSummary): boolean
  settings(): PitterSettings
  store?: Pick<Store, 'getSetting' | 'setSetting'>
  push: {
    send(a: OutgoingAlert, opts?: { accept: Accept }): Promise<void>
    dismiss?(notificationId: string): Promise<void>
  }
  /** macOS notifications (Electron main). Without it, phones only. */
  desktop?: (a: DesktopAlert) => void
  lang(): 'en' | 'ko'
  now(): number
  /** What to call the session (the tied member's name, or the session title). */
  sessionName(s: AgentSummary): string
  /** Name of the bot that has the session. undefined if none. */
  botName?(ref: { hostId: string; sessionId: string }): string | undefined
  log?: (line: string) => void
}

type RunState = { status: string; failed: boolean; need?: string; steps: Record<string, string> }
const REPEAT_MS = 60_000
/** Bells are grouped only briefly, as in orca. */
const BELL_MS = 5_000
const ENGINE = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' } as const

/**
 * Watches agent state, workflow and usage changes and makes alerts.
 * The first value of each stream is the baseline, so starting up does not pour out alerts for old states.
 */
export class Alerter extends EventEmitter {
  readonly activity: ActivityLog
  readonly attention: Attention
  private readonly sessions = new Map<string, Map<string, SessionState>>()
  private readonly notifications = new Map<string, Map<string, string>>()
  private readonly projects = new AlertProjects()
  private readonly pending = new Map<string, Promise<void>>()
  private runs: Map<string, RunState> | undefined
  private readonly over80 = new Set<string>()
  private readonly sent = new Map<string, Cooldown>()
  private notices = 0
  /** Requests already announced per space. */
  private asks = new Map<string, string>()
  /** App control requests already announced. */
  private computerAsks = new Set<string>()

  constructor(private readonly o: AlerterOptions) {
    super()
    this.activity = new ActivityLog(o.now, () => this.emit('activity'))
    this.attention = new Attention(o.now, o.store)
    this.announced = new Set(o.store?.getSetting<string[]>('ci.announced', []) ?? [])
  }

  summary(s: AgentSummary): AgentSummary {
    const state = this.sessions.get(s.hostId)?.get(s.sessionId)
    if (!state) return s
    return {
      ...s,
      ...(state.unread ? { unread: true as const } : {}),
      ...(state.seenAt !== undefined ? { seenAt: state.seenAt } : {}),
    }
  }

  seen(hostId: string, sessionId: string) {
    this.replaceNotification(hostId, sessionId)
    const state = this.sessions.get(hostId)?.get(sessionId)
    if (!state) return
    const changed = state.unread || state.seenAt === undefined
    delete state.unread
    state.seenAt = this.o.now()
    // Heartbeats update the timestamp without rebroadcasting the entire host list.
    if (changed) this.emit('attention', hostId)
  }

  // Questions can arrive before the first agent snapshot. Claim the old ID
  // synchronously so a late dismissal never clears a newer notification.
  private replaceNotification(hostId: string, sessionId: string, next?: string) {
    if (!this.o.push.dismiss) return
    const current = this.notifications.get(hostId)
    if (!next && !current?.has(sessionId)) return
    const ids = current ?? new Map<string, string>()
    const previous = ids.get(sessionId)
    if (next) {
      ids.set(sessionId, next)
      this.notifications.set(hostId, ids)
    } else {
      ids.delete(sessionId)
      if (!ids.size) this.notifications.delete(hostId)
    }
    if (previous) {
      void this.dismiss(previous)
    }
  }

  private async dismiss(id: string) {
    try {
      await this.o.push.dismiss?.(id)
    } catch {
      this.o.log?.('Could not dismiss a session notification.')
    }
  }

  watchAgents(hosts: EventEmitter, watcher: EventEmitter) {
    hosts.on('observed', (id: string, tree: TreeRepo[]) => this.projects.observe(id, tree))
    hosts.on('hosts', (list: { id: string }[]) => this.keepHosts(list.map((h) => h.id)))
    watcher.on('agents', (hostId: string, sessions: AgentSummary[]) => this.onAgents(hostId, sessions))
  }

  keepHosts(ids: string[]) {
    const present = new Set(ids)
    this.attention.keepHosts(present)
    this.projects.keep(present)
    for (const id of this.sessions.keys()) if (!present.has(id)) this.sessions.delete(id)
    for (const id of this.notifications.keys()) if (!present.has(id)) this.notifications.delete(id)
  }

  onAgents(hostId: string, list: AgentSummary[]): void {
    const baseline = !this.sessions.has(hostId)
    const known = this.sessions.get(hostId) ?? new Map<string, SessionState>()
    this.sessions.set(hostId, known)
    // Keep recent missing sessions to avoid repeating alerts after short disconnects.
    const active = new Set(list.map((s) => s.sessionId))
    const missing = [...known.keys()].filter((id) => !active.has(id))
    for (const id of missing.slice(0, -512)) {
      known.delete(id)
      this.notifications.get(hostId)?.delete(id)
    }
    for (const s of list) {
      // While disconnected, keep the last confirmed state.
      const old = known.get(s.sessionId)
      if (s.status === 'unknown' && !baseline) continue
      const prev = old?.status
      const state: SessionState = { ...old, status: s.status, worktreeId: s.worktreeId }
      known.delete(s.sessionId)
      known.set(s.sessionId, state)

      // A session seen for the first time is the baseline (the list may arrive empty before the snapshot).
      if (prev === undefined) continue
      const kind = transition(prev, s)
      if (!kind) continue
      if (kind === 'workDone' && this.o.directTurn && !this.o.directTurn(s)) continue
      if (this.attention.viewers(s).size) {
        state.seenAt = this.o.now()
        delete state.unread
      } else state.unread = true
      if (kind === 'needsYou' && this.o.assistant?.(s)) continue
      this.sessionAlert(s, kind)
    }
  }

  onWorkflows(snap: WorkflowsSnapshot): void {
    const first = this.runs === undefined
    const prev = this.runs ?? new Map()
    const next = new Map<string, RunState>()
    for (const r of snap.runs) {
      const was = prev.get(r.id)
      const failed = r.status === 'failed' || Object.values(r.steps).includes('failed')
      next.set(r.id, {
        status: r.status,
        failed: failed || !!was?.failed,
        ...(r.need ? { need: r.need.nodeId } : {}),
        steps: { ...r.steps },
      })
      if (first) continue
      const wf = snap.workflows.find((w) => w.id === r.workflowId)
      const step = (found: (id: string) => boolean) => wf?.nodes.find((n) => found(n.id))?.title
      if (failed && !was?.failed)
        this.fire({
          kind: 'failed',
          run: r.id,
          tag: 'failed-' + r.id,
          context: {
            title: maskPreview(wf?.name),
            step: step((id) => r.steps[id] === 'failed'),
            summary: maskPreview(r.error),
          },
        })
      if (r.need && was?.need !== r.need.nodeId)
        this.fire({
          kind: 'inbox',
          run: r.id,
          tag: `run-${r.id}-${r.need.nodeId}`,
          context: { title: wf?.name, step: step((id) => id === r.need?.nodeId), summary: r.need.prompt },
        })
      this.completedSteps(r, wf, was)
      this.activity.finished(r, was?.status)
    }
    this.runs = next
  }

  private completedSteps(
    r: WorkflowsSnapshot['runs'][number],
    wf: WorkflowsSnapshot['workflows'][number] | undefined,
    was?: RunState,
  ) {
    if (!wf) return
    for (const [nodeId, st] of Object.entries(r.steps)) {
      if (st !== 'done' || was?.steps[nodeId] === 'done') continue
      const node = wf.nodes.find((n) => n.id === nodeId)
      // These operations require the person's approval even when a ticket started the workflow.
      if (!node || !['action.git', 'action.pr', 'action.http', 'action.shell'].includes(node.kind)) continue
      const pushed = ['action.git', 'action.pr'].includes(node.kind) && this.o.settings().notify.pushPr
      this.fire({
        kind: pushed ? 'pushPr' : 'workDone',
        run: r.id,
        tag: `run-${r.id}-${nodeId}`,
        context: { title: wf.name, step: node.title },
      })
    }
  }

  /** Announces a space that needs an answer once per request. Waiting requests do not survive a restart, so there is no baseline. */
  onSpaces(spaces: BrowserSpaceView[]): void {
    const next = new Map<string, string>()
    for (const { id, ask, who } of spaces) {
      if (!ask) continue
      next.set(id, ask.id)
      if (this.asks.get(id) === ask.id) continue
      this.fire({
        kind: 'needsYou',
        ...(who ? { bot: who } : {}),
        context: ask.kind === 'handoff' ? { summary: ask.reason } : { site: ask.site },
        ask: ask.kind,
        space: id,
        tag: `space-${id}-${ask.id}`,
      })
    }
    this.asks = next
  }

  /** Announces an app control request once per card. The reason is text written by the agent, so it is left out. */
  onComputer(asks: ComputerAsk[], nameOf: (chat: ComputerAsk['session']) => string | undefined): void {
    const known = this.computerAsks
    this.computerAsks = new Set(asks.map((a) => a.id))
    for (const { id, kind, session, app, host } of asks) {
      if (known.has(id)) continue
      const name = nameOf(session)
      this.fire({
        kind: 'needsYou',
        ...(name ? { name } : {}),
        ...this.who(session.hostId, session.sessionId),
        detail: `${app.name} · ${host}`,
        ask: kind,
        chat: session,
        computerAskId: id,
        tag: `computer-${id}`,
      })
    }
  }

  /** The bell of a terminal nobody is watching. Rings once even if several screens report the same bell. */
  async onBell(
    terminal: NonNullable<Alert['terminal']> | string,
    find: () => Promise<{ worktree?: string; title?: string }>,
  ): Promise<void> {
    const id = typeof terminal === 'string' ? terminal : `${terminal.hostId}-${terminal.terminalId}`
    if (!this.o.settings().notify.bell || this.sent.get(`bell:bell-${id}`)?.active(this.o.now())) return
    const { worktree, title } = await find().catch((): { worktree?: string; title?: string } => ({}))
    this.fire({
      kind: 'bell',
      ...(typeof terminal === 'string' ? {} : { terminal }),
      tag: `bell-${id}`,
      ...(worktree || title ? { context: { title: worktree, terminal: title === worktree ? undefined : title } } : {}),
    })
  }

  private announced: Set<string>
  onChecks(
    ref: { hostId: string; worktreeId: string },
    url: string,
    head: string,
    context: AlertContext & Required<Pick<AlertContext, 'pr'>>,
  ) {
    const kind = context.pr.failed ? 'prChecks' : 'prPassed'
    if (!alertAllowed(this.o.settings(), kind, new Date(this.o.now()))) return
    const key = reviewKey(url, head)
    if (this.announced.has(key)) return
    this.announced.add(key)
    if (this.announced.size > 1024) this.announced.delete(this.announced.values().next().value!)
    this.o.store?.setSetting('ci.announced', [...this.announced])
    const checksTarget = reviewKey(ref.hostId, ref.worktreeId)
    this.fire({ kind, context, checksTarget, tag: `ci-${checksTarget}-${key}` }, undefined, ref)
  }

  private sessionAlert(s: AgentSummary, kind: 'needsYou' | 'workDone', question?: AgentItem) {
    const send = (items: AgentItem[]) => {
      this.fire({
        kind,
        name: this.o.sessionName(s),
        ...this.who(s.hostId, s.sessionId),
        ...sessionContext(s, kind, items, this.projects.get(s)),
        tag: 'session-' + s.hostId + '-' + s.sessionId,
      })
    }
    if (question || s.terminalId || !this.o.tail) return send(question ? [question] : [])
    if (!alertAllowed(this.o.settings(), kind, new Date(this.o.now())) || this.attention.muted(s, s.worktreeId)) return
    // Tail reads can finish out of order. Deliver replacements in event order within the worktree.
    const key = JSON.stringify([s.hostId, s.worktreeId, kind])
    const tail = this.o.tail(s).catch(() => [])
    const ready = Promise.all([this.pending.get(key), tail])
      .then(([, items]) => {
        if (this.sessions.get(s.hostId)?.get(s.sessionId)?.status === s.status) send(items)
      })
      .catch(() => this.o.log?.('Could not prepare a session notification.'))
      .finally(() => {
        if (this.pending.get(key) === ready) this.pending.delete(key)
      })
    this.pending.set(key, ready)
  }

  onChat(reply: import('@pitter/protocol').ChannelMessage, session?: Alert['session']) {
    this.fire({
      kind: 'workDone',
      tag: 'reply-' + reply.id,
      name: reply.name,
      bot: reply.name,
      ...(session ? { session } : {}),
      context: { title: maskPreview(reply.name), summary: maskPreview(reply.text, true) },
    })
  }

  onQuestion(s: AgentSummary, item?: AgentItem) {
    this.sessionAlert(s, 'needsYou', item)
  }
  onApproval(approvalId: string, quick: boolean, session?: Alert['session']) {
    this.fire({ kind: 'approval', approvalId, quick, tag: 'approval-' + approvalId }, session)
  }
  onNotice(text: string, assistant?: Alert['assistant'], briefing?: Alert['briefing']): void {
    this.fire({
      kind: 'phone',
      ...(assistant ? { assistant } : {}),
      ...(briefing ? { briefing } : {}),
      detail: text,
      tag: `notice-${++this.notices}`,
    })
  }

  /** Once when (device, engine, window) reaches 80% or more. After it drops, it can alert again. */
  onUsage(hostId: string, hostName: string, engines: EngineUsage[]): void {
    for (const e of engines)
      for (const w of e.windows) {
        const key = `${hostId}/${e.engine}/${w.kind}`
        if (w.usedPercent < 80) {
          this.over80.delete(key)
          continue
        }
        if (this.over80.has(key)) continue
        this.over80.add(key)
        this.fire({
          kind: 'alert80',
          context: {
            usage: {
              host: hostName,
              engine: ENGINE[e.engine],
              window: w.kind,
              percent: Math.round(w.usedPercent),
              ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}),
            },
          },
          tag: `usage-${key}`,
        })
      }
  }

  private who(hostId: string, sessionId: string): Pick<Alert, 'bot' | 'session'> {
    const session = { hostId, sessionId }
    const bot = this.o.botName?.(session)
    return { ...(bot ? { bot } : {}), session }
  }

  private trackNotification(a: Alert): OutgoingAlert {
    if (!this.o.push.dismiss || !a.session || (a.kind !== 'needsYou' && a.kind !== 'workDone')) return a
    const notificationId = randomUUID()
    this.replaceNotification(a.session.hostId, a.session.sessionId, notificationId)
    return { ...a, notificationId }
  }

  private fire(a: Alert, ref = a.session, workspace?: { hostId: string; worktreeId: string }): void {
    const now = this.o.now()
    const settings = this.o.settings()
    if (!alertAllowed(settings, a.kind, new Date(now))) return
    if (ref && this.attention.muted(ref, this.sessions.get(ref.hostId)?.get(ref.sessionId)?.worktreeId)) return
    const key = `${a.kind}:${a.tag}`
    const cooldown = this.sent.get(key) ?? new Cooldown()
    const accept = cooldown.recipients(
      ref ? this.attention.viewers(ref) : new Set(),
      now,
      a.kind === 'bell' ? BELL_MS : REPEAT_MS,
    )
    if (!accept) return
    this.activity.alert(a, ref, workspace)
    this.sent.set(key, cooldown)
    if (this.sent.size > 1000) this.sent.delete(this.sent.keys().next().value!)
    const level = settings.notify.level
    if (level !== 'summary') a = { ...a, level }
    const pushAlert = this.trackNotification(a)
    this.o.push.send(pushAlert, { accept }).catch((e: unknown) => this.o.log?.(`could not send push: ${String(e)}`))
    if (a.context || level === 'minimal') a = cleanAlert(a, level)
    if (accept(undefined))
      this.o.desktop?.({
        ...alertText(this.o.lang(), a),
        tag: a.tag,
        target: alertTarget(a),
        ...(ref ? { sessionAlert: true } : {}),
      })
    // Screens (remote desktops) get it too and show it in their own language.
    // Older desktop renderers index a fixed dictionary by kind.
    if (a.kind === 'failed') {
      const { title, body } = alertText(this.o.lang(), a)
      a = { ...a, kind: 'phone', workflowFailed: true, name: title, detail: body }
    }
    this.emit('alert', a, accept)
  }
}

function transition(prev: AgentSummary['status'], s: AgentSummary) {
  if (s.status === 'attention' && prev !== 'attention') return 'needsYou'
  // Terminal agents can also be idle at startup or after a stop.
  if (prev === 'working' && s.status === 'idle' && (s.terminalId === undefined || s.done)) return 'workDone'
  return undefined
}
