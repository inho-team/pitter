import { reviewKey } from '../shared/review-key.js'
import {
  alertAllowed,
  alertText,
  type AgentSummary,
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

export type DesktopAlert = { title: string; body: string; tag: string; sessionAlert?: boolean }

export type AlerterOptions = {
  assistant?(s: AgentSummary): boolean
  settings(): PitterSettings
  store?: Pick<Store, 'getSetting' | 'setSetting'>
  push: { send(a: Alert, opts?: { accept: Accept }): Promise<void> }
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

const REPEAT_MS = 60_000
/** Bells are grouped only briefly, as in orca. */
const BELL_MS = 5_000
const ENGINE = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini' } as const

/**
 * Watches agent state, workflow and usage changes and makes alerts.
 * The first value of each stream is the baseline, so starting up does not pour out alerts for old states.
 */
export class Alerter extends EventEmitter {
  readonly attention: Attention
  private readonly sessions = new Map<string, Map<string, SessionState>>()
  private runs: Map<string, { need?: string; steps: Record<string, string> }> | undefined
  private readonly over80 = new Set<string>()
  private readonly sent = new Map<string, Cooldown>()
  private notices = 0
  /** Requests already announced per space. */
  private asks = new Map<string, string>()
  /** App control requests already announced. */
  private computerAsks = new Set<string>()

  constructor(private readonly o: AlerterOptions) {
    super()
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
    const state = this.sessions.get(hostId)?.get(sessionId)
    if (!state) return
    const changed = state.unread || state.seenAt === undefined
    delete state.unread
    state.seenAt = this.o.now()
    // Heartbeats update the timestamp without rebroadcasting the entire host list.
    if (changed) this.emit('attention', hostId)
  }

  watchAgents(hosts: EventEmitter, watcher: EventEmitter) {
    hosts.on('hosts', (list: { id: string }[]) => this.keepHosts(list.map((h) => h.id)))
    watcher.on('agents', (hostId: string, sessions: AgentSummary[]) => this.onAgents(hostId, sessions))
  }

  keepHosts(ids: string[]) {
    const present = new Set(ids)
    this.attention.keepHosts(present)
    for (const id of this.sessions.keys()) if (!present.has(id)) this.sessions.delete(id)
  }

  onAgents(hostId: string, list: AgentSummary[]): void {
    const baseline = !this.sessions.has(hostId)
    const known = this.sessions.get(hostId) ?? new Map<string, SessionState>()
    this.sessions.set(hostId, known)
    // Keep recent missing sessions to avoid repeating alerts after short disconnects.
    const active = new Set(list.map((s) => s.sessionId))
    const missing = [...known.keys()].filter((id) => !active.has(id))
    for (const id of missing.slice(0, -512)) known.delete(id)
    for (const s of list) {
      // While disconnected, keep the last confirmed state.
      const old = known.get(s.sessionId)
      if (s.status === 'unknown' && !baseline) continue
      const prev = old?.status
      const state: SessionState = { ...old, status: s.status, worktreeId: s.worktreeId }
      known.delete(s.sessionId)
      known.set(s.sessionId, state)
      const tag = `session-${hostId}-${s.sessionId}`
      // A session seen for the first time is the baseline (the list may arrive empty before the snapshot).
      if (prev === undefined) continue
      const kind = transition(prev, s)
      if (!kind) continue
      if (this.attention.viewers(s).size) {
        state.seenAt = this.o.now()
        delete state.unread
      } else state.unread = true
      if (kind === 'needsYou' && this.o.assistant?.(s)) continue
      this.fire({ kind, name: this.o.sessionName(s), ...this.who(hostId, s.sessionId), tag })
    }
  }

  onWorkflows(snap: WorkflowsSnapshot): void {
    const first = this.runs === undefined
    const prev = this.runs ?? new Map()
    const next = new Map<string, { need?: string; steps: Record<string, string> }>()
    for (const r of snap.runs) {
      next.set(r.id, { ...(r.need ? { need: r.need.nodeId } : {}), steps: { ...r.steps } })
      if (first) continue
      const wf = snap.workflows.find((w) => w.id === r.workflowId)
      const was = prev.get(r.id)
      if (r.need && was?.need !== r.need.nodeId)
        this.fire({
          kind: 'inbox',
          name: wf?.name ?? '',
          detail: r.need.prompt,
          run: r.id,
          tag: `run-${r.id}-${r.need.nodeId}`,
        })
      for (const [nodeId, st] of Object.entries(r.steps)) {
        if (st !== 'done' || was?.steps[nodeId] === 'done') continue
        const node = wf?.nodes.find((n) => n.id === nodeId)
        if (node && ['action.git', 'action.pr'].includes(node.kind) && this.o.settings().notify.pushPr)
          this.fire({ kind: 'pushPr', name: wf!.name, detail: node.title, run: r.id, tag: `run-${r.id}-${nodeId}` })
        else if (node && ['action.git', 'action.pr', 'action.http', 'action.shell'].includes(node.kind))
          this.fire({ kind: 'workDone', run: r.id, tag: `run-${r.id}-${nodeId}` })
      }
    }
    this.runs = next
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
        ...(who ? { name: who, bot: who } : {}),
        detail: ask.kind === 'handoff' ? ask.reason : ask.site,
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
        tag: `computer-${id}`,
      })
    }
  }

  /** The bell of a terminal nobody is watching. Rings once even if several screens report the same bell. */
  async onBell(id: string, find: () => Promise<{ worktree?: string; title?: string }>): Promise<void> {
    if (!this.o.settings().notify.bell || this.sent.get(`bell:bell-${id}`)?.active(this.o.now())) return
    const { worktree, title } = await find().catch((): { worktree?: string; title?: string } => ({}))
    this.fire({
      kind: 'bell',
      ...(worktree ? { name: worktree } : {}),
      ...(title && title !== worktree ? { detail: title } : {}),
      tag: `bell-${id}`,
    })
  }

  private announced: Set<string>
  onChecks(ref: { hostId: string; worktreeId: string }, url: string, head: string, name: string, failed: boolean) {
    const kind = failed ? 'prChecks' : 'prPassed'
    if (!alertAllowed(this.o.settings(), kind, new Date(this.o.now()))) return
    const key = reviewKey(url, head)
    if (this.announced.has(key)) return
    this.announced.add(key)
    if (this.announced.size > 1024) this.announced.delete(this.announced.values().next().value!)
    this.o.store?.setSetting('ci.announced', [...this.announced])
    const checksTarget = reviewKey(ref.hostId, ref.worktreeId)
    this.fire({ kind, name, checksTarget, tag: `ci-${checksTarget}-${key}` })
  }

  onQuestion(s: AgentSummary) {
    this.fire({
      kind: 'needsYou',
      name: this.o.sessionName(s),
      ...this.who(s.hostId, s.sessionId),
      tag: 'session-' + s.hostId + '-' + s.sessionId,
    })
  }
  onApproval(approvalId: string, quick: boolean, session?: Alert['session']) {
    this.fire({ kind: 'approval', approvalId, quick, tag: 'approval-' + approvalId }, session)
  }
  onNotice(text: string, assistant?: 'digest' | 'upcoming'): void {
    this.fire({ kind: 'phone', ...(assistant ? { assistant } : {}), detail: text, tag: `notice-${++this.notices}` })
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
          name: hostName,
          detail: `${ENGINE[e.engine]} ${w.kind} ${Math.round(w.usedPercent)}%`,
          tag: `usage-${key}`,
        })
      }
  }

  private who(hostId: string, sessionId: string): Pick<Alert, 'bot' | 'session'> {
    const session = { hostId, sessionId }
    const bot = this.o.botName?.(session)
    return { ...(bot ? { bot } : {}), session }
  }

  private fire(a: Alert, ref = a.session): void {
    const now = this.o.now()
    if (!alertAllowed(this.o.settings(), a.kind, new Date(now))) return
    if (ref && this.attention.muted(ref, this.sessions.get(ref.hostId)?.get(ref.sessionId)?.worktreeId)) return
    const key = `${a.kind}:${a.tag}`
    const cooldown = this.sent.get(key) ?? new Cooldown()
    const accept = cooldown.recipients(
      ref ? this.attention.viewers(ref) : new Set(),
      now,
      a.kind === 'bell' ? BELL_MS : REPEAT_MS,
    )
    if (!accept) return
    this.sent.set(key, cooldown)
    if (this.sent.size > 1000) this.sent.delete(this.sent.keys().next().value!)
    this.o.push.send(a, { accept }).catch((e: unknown) => this.o.log?.(`could not send push: ${String(e)}`))
    if (accept(undefined))
      this.o.desktop?.({ ...alertText(this.o.lang(), a), tag: a.tag, ...(ref ? { sessionAlert: true } : {}) })
    // Screens (remote desktops) get it too and show it in their own language.
    this.emit('alert', a, accept)
  }
}

function transition(prev: AgentSummary['status'], s: AgentSummary) {
  if (s.status === 'attention' && prev !== 'attention') return 'needsYou'
  // Terminal agents can also be idle at startup or after a stop.
  if (prev === 'working' && s.status === 'idle' && (s.terminalId === undefined || s.done)) return 'workDone'
  return undefined
}
