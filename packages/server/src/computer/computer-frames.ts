import { randomUUID } from 'node:crypto'
import { type CliComputerAct, type ComputerLayout, usesPoint } from '@pitter/protocol'
import type { Grant } from './computer-approval.js'
import { FrameStale } from './computer-errors.js'

const TTL_MS = 60_000
/** How long an action that started in time may wait for the user's answer. */
const HOLD_MS = 5 * 60_000

type Lease = { id: string; digest: string; until: number; held?: { print: string; until: number } }

/**
 * The layout each chat last read, one per window. Coordinates are good for one action on that layout.
 * Kept only in memory and gone with the permission.
 */
export class Frames {
  private readonly leases = new WeakMap<Grant, Map<number, Lease>>()
  constructor(private readonly now: () => number) {}

  issue(g: Grant, window: number, digest: string): ComputerLayout {
    const at = this.now()
    const id = randomUUID()
    const windows = this.leases.get(g) ?? new Map<number, Lease>()
    windows.set(window, { id, digest, until: at + TTL_MS })
    this.leases.set(g, windows)
    return { id, at, digest, ttlMs: TTL_MS }
  }

  /** Checks the lease before the user is asked. The same action keeps it while the card is open. */
  hold(g: Grant, window: number, q: CliComputerAct, print: string): Lease | undefined {
    if (!usesPoint(q.action)) return undefined
    const lease = this.leases.get(g)?.get(window)
    if (!lease || (q.frame !== undefined && q.frame !== lease.id)) throw new FrameStale()
    const now = this.now()
    const held = lease.held?.print === print ? lease.held : undefined
    if (now >= (held ?? lease).until) throw new FrameStale()
    if (!held) lease.held = { print, until: now + HOLD_MS }
    return lease
  }

  /** Every action ends the window's lease, whatever comes of it. Returns the layout the device has to find. */
  spend(g: Grant, window: number, held: Lease | undefined): string | undefined {
    const current = this.leases.get(g)?.get(window)
    this.leases.get(g)?.delete(window)
    if (held && held !== current) throw new FrameStale()
    return held?.digest
  }

  clear(g: Grant): void {
    this.leases.delete(g)
  }
}
