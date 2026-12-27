import { snoozeExpiry } from '@pitter/protocol'
import type { AgentSummary, Alert, ClientMessage } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

type Ref = NonNullable<Alert['session']>
type Mute = Extract<ClientMessage, { type: 'attention.mute' }>
type View = Ref & { device?: string; until: number }
type Mutes = Map<string, number>
const setting = 'attention.mutes'
const key = (host: string, scope: Mute['scope'], id: string) => JSON.stringify([host, scope, id])

/** Each socket owns its leases. A suspended screen cannot suppress alerts indefinitely. */
export class Attention {
  private views = new Map<object, Map<string, View>>()
  private mutes: Mutes
  constructor(
    private now: () => number,
    private store?: Pick<Store, 'getSetting' | 'setSetting'>,
  ) {
    this.mutes = new Map(store?.getSetting<[string, number][]>(setting, []) ?? [])
  }

  mute(host: string, scope: Mute['scope'], id: string, duration: Mute['duration']) {
    const k = key(host, scope, id)
    const next = new Map(this.mutes)
    const now = this.now()
    for (const [name, until] of next) if (until <= now) next.delete(name)
    if (duration === 'off') next.delete(k)
    else next.set(k, snoozeExpiry(now, duration))
    this.store?.setSetting(setting, [...next])
    this.mutes = next
  }

  muted(ref: Ref, worktreeId?: string) {
    const active = (scope: Mute['scope'], id: string) => (this.mutes.get(key(ref.hostId, scope, id)) ?? 0) > this.now()
    return active('session', ref.sessionId) || (!!worktreeId && active('worktree', worktreeId))
  }

  view(socket: object, device: string | undefined, { hostId, sessionId }: Ref, on: boolean) {
    const leases = this.views.get(socket) ?? new Map<string, View>()
    const k = key(hostId, 'session', sessionId)
    for (const [id, v] of leases) if (v.until <= this.now()) leases.delete(id)
    if (on && (leases.has(k) || leases.size < 64))
      leases.set(k, { hostId, sessionId, ...(device ? { device } : {}), until: this.now() + 45000 })
    else leases.delete(k)
    if (leases.size) this.views.set(socket, leases)
    else this.close(socket)
  }

  close(socket: object) {
    this.views.delete(socket)
  }

  keepHosts(hosts: Set<string>) {
    for (const [socket, leases] of this.views) {
      for (const [id, v] of leases) if (!hosts.has(v.hostId)) leases.delete(id)
      if (!leases.size) this.close(socket)
    }
  }

  viewers(ref: Ref) {
    const devices = new Set<string | undefined>()
    for (const leases of this.views.values()) {
      const v = leases.get(key(ref.hostId, 'session', ref.sessionId))
      if (v && v.until > this.now()) devices.add(v.device)
    }
    return devices
  }
}

export type SessionState = Pick<AgentSummary, 'status' | 'worktreeId' | 'unread' | 'seenAt'>

type Device = string | undefined
export type Accept = (device: Device) => boolean

/** Track a shared deadline plus exceptions only for devices that missed a delivery. */
export class Cooldown {
  private until = -Infinity
  private exceptions = new Map<Device, number>()

  active(now: number) {
    return this.until > now
  }

  recipients(viewers: Set<Device>, now: number, interval: number): Accept | undefined {
    const all = !this.active(now)
    const previous = this.until
    if (all) this.until = now + interval
    const differing = new Set<Device>()
    for (const id of new Set([...viewers, ...this.exceptions.keys()])) {
      const deadline = this.exceptions.get(id) ?? previous
      const receive = !viewers.has(id) && deadline <= now
      if (receive !== all) differing.add(id)
      const next = receive ? now + interval : deadline
      if (next === this.until) this.exceptions.delete(id)
      else this.exceptions.set(id, next)
    }
    if (!all && !differing.size) return undefined
    return (device) => all !== differing.has(device)
  }
}
