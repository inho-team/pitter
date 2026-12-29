import { screenshotReason } from './computer-policy.js'
import { ComputerTimeline } from './computer-timeline.js'
import { auditAction } from './action-audit.js'
import { reviewAction, type Grant } from './computer-approval.js'
import {
  computerNotSent,
  findElements,
  OrcaRpcError,
  type ComputerTarget,
  type OrcaApp,
  type OrcaComputerState,
} from '../orca/client.js'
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
    const { at, conn, platform } = await this.place(q, caller)
    const apps = await this.list(at, conn)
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
    if (w.found.pids.length) return { ...w.at, app: g.app, opened: false, front: false }
    // Launch only what the card showed. The path received now is not used.
    const { launch } = launchOf(g, w.platform)
    if (!launch)
      throw new LookupError(
        400,
        'This app is not running, and its executable was not permitted. Ask the user to start it.',
      )
    await this.checkDevice(g)
    const ready = () => {
      if (!g.live) throw this.missing(w.key)
      this.execute(g)
    }
    const r = await this.run(w, g, 'open', () =>
      this.o.computer.launch(w.native ? { ...w.conn, ready } : w.conn, launch),
    )
    return { ...w.at, app: g.app, opened: r.launched, front: r.front }
  }

  async windows(q: CliComputerTarget, caller: CliCaller): Promise<CliComputerWindows> {
    const w = await this.work(q, caller)
    const g = this.granted(w.key)
    const r = await this.run(w, g, 'windows', () => this.o.computer.windows(w.conn, pid(w)))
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
        () => this.list(w.at, w.conn),
      )
    const before = q.shot ? await check() : undefined
    const s = await this.run(w, g, 'read', () =>
      this.o.computer.read(w.conn, t, { element: q.element, shot: q.shot && !before }),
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
        if (first && kind === 'enabled' && !(await this.o.computer.tellsDisabled(w.conn)))
          throw new LookupError(
            502,
            `${w.at.host}: orca on this device does not report whether an element is usable. Use --text.`,
          )
        if (t) {
          const look = async (target: ComputerTarget, quiet: boolean) => {
            const s = await this.run(w, g, 'read', () => this.o.computer.read(w.conn, target, { shot: false }), quiet)
            const hits = findElements(elements(w.native, s.treeText), value, s.disabled)
            return hits.found && (kind === 'text' || !hits.disabled) ? s : undefined
          }
          // Every read changes orca's element numbers. Read separately so they do not change to numbers the agent has not seen.
          const s = (await look({ ...t, session: `${t.session}-wait` }, !first)) && (await look(t, true))
          if (s) return { found: true, view: view(w, g, s, value) }
        } else {
          const r = await this.run(w, g, 'windows', () => this.o.computer.windows(w.conn, pid(w)), !first)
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

  private async review(g: Grant, q: CliComputerAct, window: number | undefined, signal: AbortSignal) {
    const reviewed = describe(g, q.action, window)
    if (!this.autoExec(g)) await reviewAction(this.o.approvals, g, q, window, signal)
    await this.checkDevice(g)
    return reviewed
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
    const { kind } = q.action
    let window = w.native ? readWindow(g, q.window) : q.window

    if (q.front) {
      const made = describe(g, q.action, window)
      const print = made.print
      window = made.window
      if (g.noFronts.has(print)) throw refuse(DENIED)
      if (!this.frontOk(g, print)) {
        if (caller.external) throw refuse('Interactive approval required.')
        const p = this.askFront(w, g, q, q.front.reason, made)
        const outcome = await this.answered(p, q.front.timeoutMs, signal)
        if (outcome === 'waiting') return { state: 'waiting', ...w.at, app: g.app }
        if (outcome === 'denied') throw refuse(DENIED)
        if (!g.live || !this.frontOk(g, print)) throw this.missing(w.key)
      }
      // Consume even when the adapter fails.
      g.fronts.delete(print)
      // A fresh read while the card was open may have renumbered the elements.
      if (describe(g, q.action, window).print !== print) throw new LookupError(400, READ_AGAIN)
    } else if (g.mustFront.has(kind)) throw refuse(SELF_FRONT)
    const reviewed = await this.review(g, q, window, signal)
    const t = { ...target(w, window), ...(q.front ? { front: true } : {}) }
    const ready = () => {
      signal.throwIfAborted()
      if (!g.live) throw this.missing(w.key)
      this.execute(g)
    }
    if (q.front && this.foreground) throw refuse('Another foreground action is in progress.')
    if (q.front) this.foreground = true
    try {
      const r = await this.run(w, g, kind, () => {
        if (w.native) {
          if (describe(g, q.action, window).print !== reviewed.print) throw new LookupError(400, READ_AGAIN)
          const number = 'element' in q.action ? q.action.element : q.action.kind === 'drag' ? q.action.from : undefined
          const end = q.action.kind === 'drag' ? q.action.to : undefined
          const expectedEnd = end === undefined ? undefined : g.seen.get(window ?? null)?.get(end)
          const expected = number === undefined ? undefined : g.seen.get(window ?? null)?.get(number)
          segment()
          return this.o.computer.act({ ...w.conn, expected, expectedEnd }, t, q.action, ready)
        }
        return sendAction(q, g.app.id, ready, (action) => {
          segment()
          return this.o.computer.act(w.conn, t, action, ready)
        })
      })
      if (r.front && !q.front) g.mustFront.add(kind)
      return {
        state: 'sent',
        verified: r.verified,
        ...(r.why ? { why: r.why } : {}),
        front: r.front,
        view: view(w, g, r.state),
      }
    } finally {
      if (q.front) this.foreground = false
    }
  }

  /** Called only while the permission is alive, and returns an answer only if it is from that app. */
  private async run<T extends { app: OrcaApp } | { state: OrcaComputerState }>(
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
      const mine = from.id !== null && same(from.id, g.app.id) && !blockedApp(from.id, w.platform)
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
      if (!READS.has(kind) && !computerNotSent(e)) g.seen.clear()
      if (e instanceof LookupError) throw e
      if (!quiet)
        this.record(w, kind, e instanceof OrcaRpcError ? e.code : e instanceof Error ? e.constructor.name : 'failed')
      throw computerFailure(w.at, kind, e, true)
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
