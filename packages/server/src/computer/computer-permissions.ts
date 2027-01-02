import { free } from './computer-reservation.js'
import { type Grant } from './computer-approval.js'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { RunningApp } from './local-computer.js'
import {
  flat,
  type CliComputerAct,
  type CliComputerUse,
  type CliComputerUsed,
  type CliComputerStatus,
  type CliComputerTarget,
  type ComputerAppRef,
  type ComputerAsk,
  type ComputerSnapshot,
} from '@pitter/protocol'
import { allow, type At, type CliCaller } from '../callers/cli-caller.js'
import type { Chat, Pending, Denied, Outcome, ComputerControlOptions, Work } from './computer-types.js'
export type { Chat, ComputerGuard, ComputerControlOptions, Work } from './computer-types.js'
import { LookupError } from '../shared/errors.js'
import { find, describe, same } from './computer-target.js'
import { blockedApp, isBrowser, matches } from './computer-apps.js'

import { computerFailure } from './computer-errors.js'
/** How long an unused permission or an unanswered request stays. */
const IDLE_MS = 30 * 60_000
/** How long bringing to the front can be used after it is allowed. */
const FRONT_MS = 5 * 60_000
/** How long to wait for the next command after an answer. If none comes, tell the chat. */
const RESUME_MS = 5000
const ROOTS_MAX = 500

const chatKey = (c: Chat) => `${c.hostId}\0${c.sessionId}`
export const refuse = (message: string) => new LookupError(403, message)
const STOPPED = 'The user stopped this. Do not continue another way; ask the user whether you may go on.'
export const DENIED = 'The user refused. Do not use another way; ask the user.'
export abstract class ComputerPermissions extends EventEmitter {
  private readonly grants = new Map<string, Grant>()
  private readonly denied = new Map<string, Denied>()
  private readonly asks = new Map<string, Pending>()
  /** What was stopped, and whether the agent has been told. */
  private readonly stopped = new Map<string, boolean>()
  private readonly roots = new Map<string, string>()
  /** Timer for telling the chat the answer. Cleared when the next command arrives. */
  private readonly telling = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly timer: ReturnType<typeof setInterval>
  private shown = ''
  private generation = 0
  private paused = false
  private unwatch: (() => void) | undefined

  constructor(protected readonly o: ComputerControlOptions) {
    super()
    this.syncGuard()
    o.links.on('enabled', this.enabled)
    o.links.on('off', this.disabled)
    o.links.on('policy', this.policyChanged)
    this.timer = setInterval(() => this.sweep(), 60_000)
    this.timer.unref()
  }

  private syncGuard() {
    if (this.o.links.localEnabled()) {
      this.unwatch ??= this.o.guard?.watch(() => this.pause())
      this.o.guard?.state()
    } else {
      this.unwatch?.()
      this.unwatch = undefined
    }
  }
  private readonly enabled = () => {
    this.syncGuard()
    this.changed()
  }
  private readonly disabled = (hostId: string) => {
    this.generation++
    this.syncGuard()
    this.end((x) => x.at.hostId === hostId)
  }

  async request(action: 'stop' | 'resume', caller: CliCaller) {
    const generation = this.generation
    if (!caller.local || caller.external || !(await this.o.guard?.confirm?.(action)))
      throw refuse('Only the user can confirm this in Pitter.')
    if (action === 'stop') this.pause()
    else if (this.generation === generation) this.resume()
    else throw refuse(STOPPED)
    return { paused: this.paused }
  }

  isPaused() {
    return this.paused
  }
  pause(): void {
    this.generation++
    this.paused = true
    this.emit('pause')
    for (const t of this.telling.values()) clearTimeout(t)
    this.telling.clear()
    this.end(() => true, false)
  }

  resume(): void {
    this.paused = false
    this.changed()
  }

  private readonly policyChanged = (host: string, id: string, keep: string | undefined, masksChanged: boolean) => {
    const applies = (h: string, app: ComputerAppRef) => h === host && matches(id, app.id.toLowerCase())
    for (const g of this.grants.values()) if (applies(g.at.hostId, g.app)) this.drop(g)
    for (const p of this.asks.values())
      if (p.ask.id !== keep && applies(p.ask.hostId, p.ask.app)) this.settle(p, 'gone')
    if (masksChanged) this.emit('mask', host)
    this.changed()
  }
  masks(host: string) {
    return this.o.links.policies.masks(host)
  }
  /** With unreadable rules it is not known which apps to hide, so the screen is not shown. */
  hidesScreen(host: string) {
    return this.o.links.policies.unreadable(host)
  }
  protected guard(hostId: string) {
    return this.o.links.isLocal(hostId) ? (this.o.guard?.state() ?? 'unarmed') : 'remote'
  }

  private checkInput(hostId: string) {
    if (this.paused) throw refuse(STOPPED)
    const guard = this.guard(hostId)
    if (guard === 'secure') throw refuse('Secure keyboard input is active. Input is disabled.')
    if (guard !== 'armed') throw refuse('Emergency stop is not armed on this device. Input is disabled.')
  }

  async status(q: Partial<Omit<CliComputerTarget, 'app'>>, caller: CliCaller): Promise<CliComputerStatus> {
    const h = this.o.lookup.pick(q.host ?? caller.hostId)[0]!
    const at = { hostId: h.id, host: h.name }
    allow(caller, at)
    const chat = q.me ? await this.chat(q.me, caller) : undefined
    const info = await this.o.links.inspect(h.id)
    this.sweep()
    const grants = [...this.grants.values()]
      .filter((g) => chat && chatKey(g.chat) === chatKey(chat) && g.at.hostId === h.id)
      .map((g) => ({ app: g.app.id, access: g.access }))
    const guard = info.on ? this.guard(h.id) : 'unarmed'
    const input = guard === 'armed' && !this.paused && info.accessibility === true && info.locked === false
    return { ...at, ...info, paused: this.paused, guard, input, grants }
  }

  async use(q: CliComputerUse, caller: CliCaller, signal: AbortSignal): Promise<CliComputerUsed> {
    const work = await this.work(q, caller)
    const { chat, at, found, key } = work
    const access = q.access ?? 'computer:read'
    const done = (state: 'allowed' | 'waiting') => ({ ...at, app: found.app, running: found.pids.length > 0, state })
    const policy = this.o.links.policies.resolve(at.hostId, found.app.id, this.now())
    if (policy?.mode === 'read' && access === 'computer:exec') throw refuse('This app allows read-only access.')
    const grant = this.grants.get(key)
    if (grant && (grant.access === 'computer:exec' || access === 'computer:read')) {
      grant.used = this.now()
      return done('allowed')
    }
    if (caller.external) throw refuse('Interactive approval required.')
    if (this.denied.has(key)) throw refuse(DENIED)
    // An agent that asks again without knowing it was stopped is told first.
    if (this.stopped.get(key) === false) throw this.missing(key)
    this.stopped.delete(key)
    free(this.grants, this.asks, key, chat, at, found.app)
    if (this.autoGrant(work, access, policy?.mode)) return done('allowed')
    const p = this.askUse(work, q)
    const outcome = await this.answered(p, q.timeoutMs, signal)
    if (outcome === 'denied') throw refuse(DENIED)
    if (outcome === 'gone' || (outcome === 'allowed' && !this.grants.has(key))) throw this.missing(key)
    if (outcome === 'allowed') this.checkPolicy(at.hostId, found.app.id, access)
    return done(outcome)
  }

  private autoGrant(work: Work, access: 'computer:read' | 'computer:exec', mode: string | undefined) {
    const { chat, at, key, found } = work
    // A Windows process-name rule must never authorize a caller-supplied executable path.
    if (
      (mode === 'read' || mode === 'exec-allow') &&
      !(work.platform === 'win32' && found.launch && access === 'computer:exec')
    ) {
      this.grant({
        access,
        key,
        chat,
        at,
        app: found.app,
        ...(found.launch && work.platform !== 'win32' ? { launch: found.launch } : {}),
      })
      this.changed()
      return true
    }
    return false
  }
  private askUse({ chat, at, found, key }: Work, q: CliComputerUse) {
    const access = q.access ?? 'computer:read'
    let p = [...this.asks.values()].find((x) => x.key === key && x.ask.kind === 'use')
    if (p && p.ask.kind === 'use' && p.ask.access !== access) throw refuse('Another permission request is pending.')
    if (!p) {
      const running = found.pids.length > 0
      p = this.ask(key, {
        id: randomUUID(),
        kind: 'use',
        access,
        session: chat,
        ...at,
        app: found.app,
        reason: q.reason,
        running,
        ...(found.launch ? { launch: found.launch } : {}),
        browser: isBrowser(found.app.id),
      })
      if (found.launch) p.launch = found.launch
    }
    return p
  }
  protected autoExec(g: Grant) {
    return g.policy?.mode === 'exec-allow' && (g.policy.until ?? 0) > this.now()
  }

  protected execute(g: Grant) {
    if (g.policy?.mode === 'exec-allow' && !this.autoExec(g)) throw this.missing(g.key)
    if (g.access !== 'computer:exec') throw refuse('Read-only permission. Request computer:exec with use --exec.')
    this.checkInput(g.at.hostId)
  }

  // Screen

  snapshot(): ComputerSnapshot {
    const row = ({ id, chat, at, app, access }: Grant | Denied) => ({ id, access, session: chat, ...at, app })
    return {
      ...(this.paused ? { paused: true } : {}),
      ...(this.o.links.localEnabled() ? { guard: this.o.guard?.state() ?? 'unarmed' } : {}),
      asks: [...this.asks.values()].map((p) => p.ask),
      uses: [
        ...[...this.grants.values()].map((g) => ({
          ...row(g),
          ...(g.policy ? { policy: g.policy } : {}),
          state: 'allowed' as const,
        })),
        ...[...this.denied.values()].map((d) => ({ ...row(d), state: 'denied' as const })),
      ],
    }
  }

  answer(id: string, ok: boolean): void {
    this.sweep()
    const p = this.asks.get(id)
    if (!p) throw new LookupError(404, 'This request has already ended.')
    const { ask, key, front } = p
    const { hostId, host, app, session } = ask
    const mode = this.o.links.policies.resolve(hostId, app.id, this.now())?.mode
    const access =
      ask.kind === 'use' ? (mode === 'read' ? 'computer:read' : (ask.access ?? 'computer:read')) : 'computer:exec'
    if (ok) this.checkPolicy(hostId, app.id, access)
    if (front) {
      if (ok) front.grant.fronts.set(front.print, this.now() + FRONT_MS)
      else front.grant.noFronts.add(front.print)
    } else if (ok)
      this.grant({ access, key, chat: session, at: { hostId, host }, app, ...(p.launch ? { launch: p.launch } : {}) })
    else if (mode !== 'deny') {
      const launch = p.launch ? { launch: p.launch } : {}
      this.denied.set(key, { access, id: randomUUID(), key, chat: session, at: { hostId, host }, app, ...launch })
    }
    const heard = p.waiters.size > 0
    this.settle(p, ok ? 'allowed' : 'denied')
    this.changed()
    if (heard) return
    const what = front
      ? 'bringing the window to the front for'
      : access === 'computer:read'
        ? 'read-only access to'
        : 'control of'
    const next = !ok
      ? 'Do not continue another way.'
      : front
        ? 'Running the same command again within 5 minutes works once.'
        : 'Continue what you were doing.'
    this.tellLater(session, key, `${ok ? 'allowed' : 'refused'} ${what} ${flat(app.name)} on ${flat(host)}. ${next}`)
  }

  /** Ends all permissions and requests of that chat. Actions already sent cannot be undone. */
  stop(chat: Chat): void {
    const mine = (c: Chat) => chatKey(c) === chatKey(chat)
    for (const g of this.grants.values()) if (mine(g.chat)) this.stopped.set(g.key, false)
    for (const p of this.asks.values()) if (mine(p.ask.session)) this.stopped.set(p.key, false)
    this.end((x) => mine(x.chat), false)
    this.o.log(`app control stopped: ${chat.hostId.slice(0, 8)} ${this.time()}`)
  }

  /** Turns a refusal into a permission. */
  permit(id: string): void {
    if (this.paused) throw refuse(STOPPED)
    const d = [...this.denied.values()].find((x) => x.id === id)
    if (!d) throw new LookupError(404, 'This refusal has already ended.')
    this.sweep()
    this.checkPolicy(d.at.hostId, d.app.id, d.access)
    free(this.grants, this.asks, d.key, d.chat, d.at, d.app)
    this.denied.delete(d.key)
    this.grant(d)
    this.changed()
    this.tellLater(
      d.chat,
      d.key,
      `changed ${d.access} for ${flat(d.app.name)} on ${flat(d.at.host)} to allowed. Continue what you were doing.`,
    )
  }

  // Ending

  /** The chat list of that device changed. Ends what belongs to closed chats. */
  onAgents(hostId: string): void {
    if (!this.o.chats.ready(hostId)) return
    this.end(({ chat }) => chat.hostId === hostId && !this.o.chats.has(hostId, chat.sessionId))
  }

  sweep(): void {
    const old = this.now() - IDLE_MS
    for (const g of this.grants.values())
      if ((!g.busy && g.used <= old) || (g.policy?.mode === 'exec-allow' && !this.autoExec(g))) this.drop(g)
    for (const p of this.asks.values()) if (p.made <= old) this.settle(p, 'gone')
    this.changed()
  }

  close(): void {
    this.o.links.off('enabled', this.enabled)
    this.o.links.off('off', this.disabled)
    this.o.links.off('policy', this.policyChanged)
    this.unwatch?.()
    clearInterval(this.timer)
    for (const t of this.telling.values()) clearTimeout(t)
    this.telling.clear()
    this.end(() => true)
  }

  /** A refusal is forgotten only when the chat or device ends. */
  private end(of: (x: { chat: Chat; at: At }) => boolean, denials = true): void {
    for (const g of this.grants.values()) if (of(g)) this.drop(g)
    for (const p of this.asks.values())
      if (of({ chat: p.ask.session, at: { hostId: p.ask.hostId, host: p.ask.host } })) this.settle(p, 'gone')
    if (denials) for (const d of this.denied.values()) if (of(d)) this.denied.delete(d.key)
    this.changed()
  }

  protected interruptActions(host: string) {
    for (const g of this.grants.values()) {
      if (g.at.hostId !== host) continue
      const previous = g.intervention
      g.intervention = new AbortController()
      previous.abort()
      g.fronts.clear()
    }
    for (const p of this.asks.values()) if (p.front && p.ask.hostId === host) this.settle(p, 'gone')
  }

  protected drop(g: Grant): void {
    g.live = false
    this.grants.delete(g.key)
    g.intervention.abort()
    for (const p of this.asks.values()) if (p.front?.grant === g) this.settle(p, 'gone')
  }

  private settle(p: Pending, outcome: Outcome): void {
    p.outcome = outcome
    this.asks.delete(p.ask.id)
    for (const wake of p.waiters) wake()
  }

  private grant(d: Omit<Denied, 'id'>): void {
    const old = this.grants.get(d.key)
    if (old) this.drop(old)
    this.stopped.delete(d.key)
    const policy = this.o.links.policies.resolve(d.at.hostId, d.app.id, this.now())
    this.grants.set(d.key, {
      ...(policy ? { policy: { mode: policy.mode, ...(policy.until ? { until: policy.until } : {}) } } : {}),
      id: randomUUID(),
      key: d.key,
      access: d.access,
      chat: d.chat,
      at: d.at,
      app: d.app,
      ...(d.launch ? { launch: d.launch } : {}),
      used: this.now(),
      busy: 0,
      live: true,
      intervention: new AbortController(),
      seen: new Map(),
      mustFront: new Set(),
      fronts: new Map(),
      noFronts: new Set(),
    })
  }

  private ask(key: string, ask: ComputerAsk, front?: Pending['front']): Pending {
    const p: Pending = { ask, key, made: this.now(), waiters: new Set(), ...(front ? { front } : {}) }
    this.asks.set(ask.id, p)
    this.changed()
    return p
  }

  protected async answered(p: Pending, timeoutMs: number, signal: AbortSignal): Promise<Outcome | 'waiting'> {
    if (p.outcome) return p.outcome
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        p.waiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      signal.addEventListener('abort', done)
      p.waiters.add(done)
      if (signal.aborted) done()
    })
    // The command disconnected. Even if an answer came, this request does nothing.
    signal.throwIfAborted()
    return p.outcome ?? 'waiting'
  }

  private tellLater(chat: Chat, key: string, text: string): void {
    clearTimeout(this.telling.get(key))
    const timer = setTimeout(() => {
      this.telling.delete(key)
      this.o.tell(chat, `[pitter] The user ${text}`).catch((e: unknown) => this.note(chat.hostId, 'notice', e))
    }, RESUME_MS)
    timer.unref()
    this.telling.set(key, timer)
  }

  protected changed(): void {
    const snap = this.snapshot()
    const now = JSON.stringify(snap)
    if (now === this.shown) return
    this.shown = now
    this.emit('computer', snap)
  }

  // Finding the target

  /** The calling chat and the target device. */
  protected async place(q: { me: string; host?: string | undefined }, caller: CliCaller) {
    const chat = await this.chat(q.me, caller)
    const h = this.o.lookup.pick(q.host ?? caller.hostId)[0]!
    const at: At = { hostId: h.id, host: h.name }
    allow(caller, at)
    return { chat, at, ...this.o.links.get(h.id) }
  }

  protected async work(q: { me: string; host?: string | undefined; app: string }, caller: CliCaller): Promise<Work> {
    if (this.paused) throw refuse(STOPPED)
    const generation = this.generation
    const { chat, at, platform } = await this.place(q, caller)
    const found = find(await this.list(at), q.app, platform, (a) =>
      [...this.grants.values()].find(
        (g) =>
          chatKey(g.chat) === chatKey(chat) &&
          g.at.hostId === at.hostId &&
          [g.app.id, g.app.name, g.launch].some((x) => x !== undefined && same(x, a)),
      ),
    )
    if (generation !== this.generation || this.paused) throw refuse(STOPPED)
    this.sweep()
    const why = blockedApp(found.app.id, platform)
    if (why) throw refuse(`${found.app.name} cannot be controlled. ${why}.`)
    this.checkPolicy(at.hostId, found.app.id)
    const key = `${chatKey(chat)}\0${at.hostId}\0${found.app.id.toLowerCase()}`
    clearTimeout(this.telling.get(key))
    this.telling.delete(key)
    return { chat, at, platform, found, key }
  }

  private async chat(me: string, caller: CliCaller): Promise<Chat> {
    const no = () => refuse('App control is available only to an agent running in an open chat in Pitter.')
    const { hostId } = caller
    if (!hostId) throw no()
    const known = `${hostId}\0${me}`
    let sessionId = this.roots.get(known)
    if (sessionId === undefined) {
      sessionId = await this.o.root(hostId, me).catch((e: unknown) => {
        this.note(hostId, 'chat check', e)
        throw no()
      })
      this.roots.set(known, sessionId)
      if (this.roots.size > ROOTS_MAX) this.roots.delete(this.roots.keys().next().value!)
    }
    if (!this.o.chats.has(hostId, sessionId)) throw no()
    return { hostId, sessionId }
  }

  protected async list(at: At): Promise<RunningApp[]> {
    try {
      return await this.o.computer.apps()
    } catch (e) {
      this.note(at.hostId, 'app list', e)
      throw computerFailure(at, e)
    }
  }

  // Checking permission

  private checkPolicy(host: string, app: string, access?: string) {
    if (this.o.links.policies.unreadable(host))
      throw refuse('The app rules could not be read. Choose them again in Settings.')
    const mode = this.o.links.policies.resolve(host, app, this.now())?.mode
    if (mode === 'deny' || (mode === 'read' && access === 'computer:exec'))
      throw refuse('This app permission is blocked.')
  }
  protected granted(key: string): Grant {
    const g = this.grants.get(key)
    if (!g) throw this.missing(key)
    return g
  }

  protected missing(key: string): LookupError {
    if (this.paused) throw refuse(STOPPED)
    if (this.denied.has(key)) return refuse(DENIED)
    if (this.stopped.has(key)) {
      this.stopped.set(key, true)
      return refuse(STOPPED)
    }
    return refuse(
      'You have no permission for this app (it ends after 30 minutes without use). Ask with pitter computer use.',
    )
  }

  protected frontOk(g: Grant, print: string): boolean {
    return (g.fronts.get(print) ?? 0) > this.now()
  }

  protected askFront(w: Work, g: Grant, q: CliComputerAct, reason: string, made: ReturnType<typeof describe>) {
    const { print } = made
    return (
      [...this.asks.values()].find((x) => x.front?.grant === g && x.front.print === print) ??
      this.ask(
        w.key,
        {
          id: randomUUID(),
          kind: 'front',
          session: w.chat,
          ...w.at,
          app: g.app,
          reason,
          action: q.action.kind,
          ...(made.on ? { on: made.on } : {}),
          ...('text' in q.action ? { chars: [...q.action.text].length } : {}),
        },
        { grant: g, print },
      )
    )
  }
  /** Raw text that may contain screen text is not kept. */
  private note(hostId: string, what: string, e: unknown): void {
    this.o.log(
      `app control failed: ${hostId.slice(0, 8)}: ${what}: ${e instanceof Error ? e.constructor.name : typeof e} ${this.time()}`,
    )
  }

  protected time(): string {
    return new Date(this.now()).toISOString()
  }

  protected now(): number {
    return (this.o.now ?? Date.now)()
  }
}
