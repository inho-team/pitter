import { terminalReply, type ClientMessage } from '@pitter/protocol'
import type { WsOptions } from './ws-options.js'
import { isPitterTerminal } from '../shared/terminal-id.js'
import type { Viewer } from '../terminals/terminal-relay.js'
import { ExecutionLocked } from '../shared/http.js'
import { InputQueue } from '../terminals/input-queue.js'

type Ref = { hostId: string; terminalId: string }
type Size = { cols: number; rows: number }
type Attach = Extract<ClientMessage, { type: 'terminal.attach' }>
const key = (m: Ref) => m.hostId + '\0' + m.terminalId
type Seat = Size & { phone: boolean; observer: boolean; quiet: boolean }

/** Shared across sockets. Leaving never promotes a passive screen or changes the grid. */
export class Leaders {
  private readonly owners = new Map<string, Viewer>()
  claim(m: Ref, viewer: Viewer) {
    const changed = this.owners.get(key(m)) !== viewer
    this.owners.set(key(m), viewer)
    return changed
  }
  leave(k: string, viewer: Viewer) {
    if (this.owners.get(k) === viewer) this.owners.delete(k)
  }
  current(m: Ref) {
    return this.owners.get(key(m))
  }
}

export class ViewerControl {
  private readonly seats = new Map<string, Seat>()
  private readonly inputs = new Map<string, InputQueue>()
  constructor(
    private readonly opts: WsOptions,
    private readonly viewer: Viewer,
    private readonly leaders: Leaders,
    private readonly fail: (e: unknown) => void,
  ) {}

  observer(m: Ref) {
    return this.seats.get(key(m))?.observer === true
  }

  async attach(m: Attach, device: boolean, current: () => boolean) {
    const { hostId: h, terminalId: t, cols, rows } = m
    const { phoneFit, relay, terminals } = this.opts
    const seat = { phone: device || !!m.phone, observer: !!m.observer, quiet: !!m.resumed, cols, rows }
    const passive = seat.observer || seat.quiet
    if (seat.observer || !seat.phone) phoneFit.detach(this.viewer, h, t)
    this.seats.set(key(m), seat)
    if (seat.observer) this.leaders.leave(key(m), this.viewer)
    if (!passive) this.leaders.claim(m, this.viewer)
    const owned = isPitterTerminal(t)
    if (owned && !passive) {
      if (seat.phone) await phoneFit.attach(this.viewer, h, t, { cols, rows })
      else await terminals.viewport(h, t, cols, rows)
      if (!current()) return
    }
    const shared = relay.watching(h, t)
    await relay.attach(this.viewer, h, t, cols, rows, passive)
    if (!current()) return
    const fit = phoneFit.state(h, t)
    const active = !passive && this.leaders.current(m) === this.viewer
    if (!owned && active) {
      if (seat.phone) return phoneFit.attach(this.viewer, h, t, { cols, rows })
      if (shared && !fit) return this.activate(m, { cols, rows })
    }
    if (fit) this.viewer.send({ v: 1, type: 'terminal.fit', ...fit })
  }

  async activate(m: Ref, size?: Size) {
    const seat = this.seats.get(key(m))
    if (!seat || seat.observer) return
    const { hostId: h, terminalId: t } = m
    const changed = this.leaders.claim(m, this.viewer)
    if (!changed && !size && !seat.quiet && (seat.phone || !this.opts.phoneFit.state(h, t))) return
    if (size) Object.assign(seat, { cols: size.cols, rows: size.rows })
    const { cols, rows } = seat
    const { phoneFit, terminals, relay } = this.opts
    const quiet = seat.quiet
    seat.quiet = false
    if (seat.phone) {
      if (quiet || (!size && changed)) return phoneFit.attach(this.viewer, h, t, { cols, rows })
      return phoneFit.resize(this.viewer, h, t, { cols, rows })
    }
    if (phoneFit.state(h, t)) await phoneFit.restore(h, t)
    if (this.leaders.current(m) !== this.viewer) return
    await terminals.viewport(h, t, cols, rows)
    if (!isPitterTerminal(t) && this.leaders.current(m) === this.viewer) relay.size(h, t, cols, rows)
  }

  input(m: Extract<ClientMessage, { type: 'terminal.input' }>, canExecute?: (token?: string) => boolean) {
    if (this.observer(m)) return
    const { hostId: h, terminalId: t, data } = m
    if (terminalReply(data)) {
      if (isPitterTerminal(t) && data !== '\x1b[I' && data !== '\x1b[O') return
      const leader = this.leaders.current(m)
      if (leader && leader !== this.viewer) return
      return this.opts.terminals.input(h, t, data, 'automatic')
    }
    if (m.automatic) return
    const check = (token?: string) => {
      if (canExecute && !canExecute(token)) throw new ExecutionLocked()
    }
    check(m.unlockToken)
    void this.activate(m).catch(this.fail)
    const k = key(m)
    let q = this.inputs.get(k)
    if (!q) {
      q = new InputQueue((text, token) => this.opts.terminals.input(h, t, text, 'human', () => check(token)), this.fail)
      this.inputs.set(k, q)
    }
    q.push(data, m.unlockToken)
  }

  detach(m: Ref) {
    this.leaders.leave(key(m), this.viewer)
    this.seats.delete(key(m))
    this.opts.relay.detach(this.viewer, m.hostId, m.terminalId)
    this.opts.phoneFit.detach(this.viewer, m.hostId, m.terminalId)
  }
  close() {
    for (const k of this.seats.keys()) this.leaders.leave(k, this.viewer)
    this.opts.relay.detachAll(this.viewer)
    this.opts.phoneFit.detachAll(this.viewer)
  }
}
