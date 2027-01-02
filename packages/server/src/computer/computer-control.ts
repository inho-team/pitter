import { screenshotReason } from './computer-policy.js'
import { ComputerTimeline } from './computer-timeline.js'
import { auditAction } from './action-audit.js'
import { ControlLease } from './control-lease.js'
import { reviewAction, type Grant } from './computer-approval.js'
import type { RunningApp, WindowState } from './local-computer.js'
import {
  type CliComputerAct,
  type CliComputerActed,
  type CliComputerApps,
  type CliComputerLook,
  type CliComputerOpened,
  type CliComputerTarget,
  type CliComputerView,
  type CliComputerWait,
  type CliComputerWaited,
  type CliComputerWindows,
} from '@pitter/protocol'
import { type CliCaller } from '../callers/cli-caller.js'
import { LookupError } from '../shared/errors.js'
import {
  view,
  elements,
  pid,
  target,
  NotYet,
  matches,
  sendAction,
  describe,
  refOf,
  launchOf,
  sleep,
  same,
  READ_AGAIN,
} from './computer-target.js'
import { blockedApp } from './computer-apps.js'

import { computerFailure, READS } from './computer-errors.js'
import { ComputerPermissions, type Work, refuse, DENIED } from './computer-permissions.js'
export type { Chat, ComputerGuard, ComputerControlOptions } from './computer-permissions.js'
const POLL_MS = 500
const SELF_FRONT =
  'This app comes to the front by itself on an action like this. If it is really needed, add --front --reason <reason> to the same command.'

/**
 * Lets a chat's agent read and control only permitted apps (design: krill-cli-computer).
 * Permissions are per chat, device and app, and live only in memory. Changes emit 'computer' (ComputerSnapshot).
 */
export class ComputerControl extends ComputerPermissions {
  readonly timeline: ComputerTimeline
  constructor(options: import('./computer-permissions.js').ComputerControlOptions & { dataDir?: string }) {
    super(options)
    this.timeline = new ComputerTimeline({
      dir: options.dataDir,
      now: () => this.now(),
      uses: () => this.snapshot().uses,
      log: options.log,
    })
  }
  override close() {
    this.timeline.close()
    super.close()
  }
  readonly control = new ControlLease(
    () => this.isPaused(),
    (host) => {
      this.emit('control', host)
      this.changed()
    },
    (host) => this.emit('release-input', host),
    (host) => this.interruptActions(host),
  )
  override snapshot() {
    const controls = this.control?.snapshot()
    return { ...super.snapshot(), ...(controls?.length ? { controls } : {}) }
  }
  override pause() {
    super.pause()
    this.control?.pause()
  }
  async handover(q: CliComputerTarget & { reason: string }, caller: CliCaller) {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    this.execute(g)
    this.control.request(w.at.hostId, { app: g.app.name, session: w.chat, action: 'handover', reason: q.reason })
    this.timeline.handOver(g.chat)
    return { waiting: true }
  }
  private foreground = false
  private async checkDevice(g: Grant) {
    const info = await this.o.links.inspect(g.at.hostId)
    if (!g.live) throw this.missing(g.key)
    this.execute(g)
    if (info.locked === true) throw refuse('The screen is locked.')
    if (info.locked !== false || info.accessibility !== true)
      throw refuse('Cannot confirm accessibility permission and an unlocked screen.')
  }

  // Commands

  async apps(q: { me: string; host?: string | undefined }, caller: CliCaller): Promise<CliComputerApps> {
    const { at, platform } = await this.place(q, caller)
    const apps = await this.list(at)
    const seen = new Set<string>()
    return {
      ...at,
      apps: apps.flatMap((a) => {
        if (!a.id || seen.has(`${a.id}\0${a.pid}`)) return []
        seen.add(`${a.id}\0${a.pid}`)
        return [
          {
            ...refOf(a, platform),
            pid: a.pid,
            blocked:
              blockedApp(a.id, platform) !== undefined ||
              this.o.links.policies.resolve(at.hostId, a.id)?.mode === 'deny',
          },
        ]
      }),
    }
  }

  /** Launches an app in the background. If the app that started is not the permitted one, ends the permission. */
  async open(q: CliComputerTarget, caller: CliCaller): Promise<CliComputerOpened> {
    const w = await this.work(q, caller)
    return auditAction(
      this.timeline,
      w,
      undefined,
      false,
      () => this.now(),
      () => this.openApp(w),
    )
  }
  private async openApp(w: Work): Promise<CliComputerOpened> {
    const g = this.granted(w.key)
    this.execute(g)
    this.control.available(w.at.hostId)
    const uninterrupted = this.control.guard(g)
    if (w.found.pids.length) return { ...w.at, app: g.app, opened: false, front: false }
    // Launch only what the card showed. The path received now is not used.
    const { launch } = launchOf(g, w.platform)
    if (!launch)
      throw new LookupError(
        400,
        'This app is not running, and its executable was not permitted. Ask the user to start it.',
      )
    await this.checkDevice(g)
    uninterrupted()
    const lease = this.control.begin(w.at.hostId, { app: g.app.name, session: w.chat, action: 'open' })
    const ready = () => {
      if (!g.live) throw this.missing(w.key)
      this.execute(g)
      lease.check()
    }
    try {
      const r = await this.run(w, g, 'open', () => this.o.computer.launch(g.app.id, launch, ready))
      lease.check()
      return { ...w.at, app: g.app, opened: r.launched, front: r.front }
    } finally {
      lease.end()
    }
  }

  async windows(q: CliComputerTarget, caller: CliCaller): Promise<CliComputerWindows> {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    const r = await this.run(w, g, 'windows', () => this.o.computer.windows(g.app.id, pid(w)))
    return { ...w.at, app: g.app, windows: r.windows }
  }

  async read(q: CliComputerLook, caller: CliCaller): Promise<CliComputerView> {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    const t = target(w, q.window)
    const check = () =>
      screenshotReason(
        w,
        () => this.guard(w.at.hostId),
        this.masks(w.at.hostId),
        () => this.list(w.at),
      )
    const before = q.shot ? await check() : undefined
    const s = await this.run(w, g, 'read', () =>
      this.o.computer.read(g.app.id, t, { element: q.element, shot: q.shot && !before }),
    )
    const reason = before ?? (q.shot ? await check() : undefined)
    if (!g.live) throw this.missing(g.key)
    return view(w, g, reason ? { ...s, shot: null, shotFailed: reason } : s, q.find, q.shot)
  }

  /** Reads again until the condition holds. Waits even if the app or window does not exist yet. */
  async wait(q: CliComputerWait, caller: CliCaller, signal: AbortSignal): Promise<CliComputerWaited> {
    const { kind, value } = q.until
    const end = this.now() + q.timeoutMs
    for (let first = true; ; first = false) {
      try {
        const w = await this.work(q, caller)
        const g = this.granted(w.key)
        const t = kind === 'title' ? undefined : target(w, q.window)
        if (t) {
          const s = await this.run(w, g, 'read', () => this.o.computer.read(g.app.id, t, { shot: false }), !first)
          const disabled = new Set(s.disabled)
          if (elements(s.treeText).some((e) => matches(e.label, value) && (kind === 'text' || !disabled.has(e.index))))
            return { found: true, view: view(w, g, s, value) }
        } else {
          const r = await this.run(w, g, 'windows', () => this.o.computer.windows(g.app.id, pid(w)), !first)
          const windows = r.windows.filter((x) => x.title.toLowerCase().includes(value.toLowerCase()))
          if (windows.length) return { found: true, windows }
        }
      } catch (e) {
        if (!(e instanceof NotYet)) throw e
      }
      const left = end - this.now()
      if (left <= 0) return { found: false }
      await sleep(Math.min(this.o.pollMs ?? POLL_MS, left), signal)
    }
  }

  private beginAction(w: Work, g: Grant, q: CliComputerAct, window: number | undefined) {
    const point = 'at' in q.action ? q.action.at : 'fromAt' in q.action ? q.action.fromAt : undefined
    // Editable elements can include their value in the first line. Only share named controls.
    const label = q.action.kind === 'click' ? describe(g, q.action, window).on : ''
    const named = /^(?:button|checkbox|radio button|menu item|tab|switch) /i.test(label)
    return this.control.begin(w.at.hostId, {
      app: g.app.name,
      session: w.chat,
      action: q.action.kind,
      point,
      ...(named ? { target: label } : {}),
    })
  }
  protected override drop(g: Grant) {
    super.drop(g)
    this.control?.forget(g.at.hostId, g.chat)
  }
  async act(q: CliComputerAct, caller: CliCaller, signal: AbortSignal): Promise<CliComputerActed> {
    const w = await this.work(q, caller)
    return auditAction(
      this.timeline,
      w,
      q,
      this.o.guard?.state() === 'secure',
      () => this.now(),
      (segment) => this.perform(w, q, caller, signal, segment),
    )
  }
  private async perform(
    w: Work,
    q: CliComputerAct,
    caller: CliCaller,
    signal: AbortSignal,
    segment: () => void,
  ): Promise<CliComputerActed> {
    const g = this.granted(w.key)
    this.execute(g)
    this.control.checkStart(w.at.hostId, Boolean(q.front), this.foreground)
    const uninterrupted = this.control.guard(g)
    const { kind } = q.action
    const window = readWindow(g, q.window)

    if (q.front) {
      const made = describe(g, q.action, window)
      const print = made.print
      if (g.noFronts.has(print)) throw refuse(DENIED)
      if (!this.frontOk(g, print)) {
        if (caller.external) throw refuse('Interactive approval required.')
        const p = this.askFront(w, g, q, q.front.reason, made)
        const outcome = await this.answered(p, q.front.timeoutMs, signal)
        uninterrupted()
        if (outcome === 'waiting') return { state: 'waiting', ...w.at, app: g.app }
        if (outcome === 'denied') throw refuse(DENIED)
        if (!g.live || !this.frontOk(g, print)) throw this.missing(w.key)
      }
      // Consume even when the adapter fails.
      g.fronts.delete(print)
      // A fresh read while the card was open may have renumbered the elements.
      if (describe(g, q.action, window).print !== print) throw new LookupError(400, READ_AGAIN)
    } else if (g.mustFront.has(kind)) throw refuse(SELF_FRONT)
    const reviewed = describe(g, q.action, window)
    if (!this.autoExec(g)) await reviewAction(this.o.approvals, g, q, window, signal)
    await this.checkDevice(g)
    const t = { ...target(w, window), ...(q.front ? { front: true } : {}) }
    if (q.front && this.foreground) throw refuse('Another foreground action is in progress.')
    uninterrupted()
    const lease = this.beginAction(w, g, q, window)
    const ready = () => {
      signal.throwIfAborted()
      if (!g.live) throw this.missing(w.key)
      this.execute(g)
      lease.check()
    }
    if (q.front) this.foreground = true
    try {
      const r = await this.run(w, g, kind, () => {
        if (describe(g, q.action, window).print !== reviewed.print) throw new LookupError(400, READ_AGAIN)
        const number = 'element' in q.action ? q.action.element : q.action.kind === 'drag' ? q.action.from : undefined
        const end = q.action.kind === 'drag' ? q.action.to : undefined
        const expectedEnd = end === undefined ? undefined : g.seen.get(window)?.get(end)
        const expected = number === undefined ? undefined : g.seen.get(window)?.get(number)
        return sendAction(q, g.app.id, ready, (action) => {
          segment()
          return this.o.computer.act({ bundle: g.app.id, expected, expectedEnd }, t, action, ready)
        })
      })
      lease.check()
      if (r.front && !q.front) g.mustFront.add(kind)
      return {
        state: 'sent',
        verified: r.verified,
        front: r.front,
        view: view(w, g, r.state),
      }
    } finally {
      lease.end()
      if (q.front) this.foreground = false
    }
  }

  /** Called only while the permission is alive, and returns an answer only if it is from that app. */
  private async run<T extends { app: RunningApp } | { state: WindowState }>(
    w: Work,
    g: Grant,
    kind: string,
    call: () => Promise<T>,
    quiet = false,
  ): Promise<T> {
    if (!g.live) throw this.missing(w.key)
    g.busy++
    g.used = this.now()
    try {
      const r = await call()
      const from = 'state' in r ? r.state.app : r.app
      const mine = same(from.id, g.app.id) && !blockedApp(from.id, w.platform)
      if (!quiet)
        this.record(
          w,
          kind,
          mine ? ('verified' in r ? (r.verified ? 'verified' : 'not verified') : 'done') : 'other app',
        )
      if (!g.live) throw this.missing(w.key)
      if (!mine) {
        this.drop(g)
        this.changed()
        throw refuse(
          `The app that answered is not the permitted one (${g.app.id}), so the permission was ended. The content was discarded.`,
        )
      }
      return r
    } catch (e) {
      // If the action may have happened, do not trust the element numbers read earlier either.
      if (!READS.has(kind)) g.seen.clear()
      if (e instanceof LookupError) throw e
      if (!quiet) this.record(w, kind, e instanceof Error ? e.constructor.name : 'failed')
      throw computerFailure(w.at, e)
    } finally {
      g.busy--
      g.used = this.now()
    }
  }

  private record(w: Work, kind: string, result: string): void {
    this.o.log(`app control: ${w.at.hostId.slice(0, 8)} ${w.found.app.id} ${kind} ${result} ${this.time()}`)
  }
}

function readWindow(g: Grant, requested?: number) {
  const id = requested ?? g.last
  if (id == null || !g.seen.has(id)) throw new LookupError(400, READ_AGAIN)
  return id
}
