import { LookupError } from '../shared/errors.js'

type Detail = {
  app: string
  action: string
  session: { hostId: string; sessionId: string }
  reason?: string
  target?: string
  point?: { x: number; y: number } | undefined
}
type Lease = { detail: Detail; running: boolean; interrupted: boolean; ended?: boolean; viewer?: symbol | undefined }

const conflict = () =>
  new LookupError(409, 'Another action or viewer has control. Wait for control to return before trying again.')

export class ControlLease {
  private hosts = new Map<string, Lease>()
  constructor(
    private paused: () => boolean,
    private publish: (host: string) => void,
    private release: (host: string) => void,
    private interrupt: (host: string) => void,
  ) {}
  guard(grant: { intervention: AbortController }) {
    const before = grant.intervention
    return () => {
      if (before !== grant.intervention) throw conflict()
    }
  }
  available(host: string) {
    if (this.paused() || this.hosts.has(host)) throw conflict()
  }
  checkStart(host: string, front: boolean, foreground: boolean) {
    if (!front || !foreground || !this.hosts.get(host)?.running) this.available(host)
  }
  forget(host: string, session: Detail['session']) {
    const current = this.hosts.get(host)?.detail.session
    if (current?.hostId === session.hostId && current.sessionId === session.sessionId) this.reset(host)
  }
  input(host: string, viewer: symbol) {
    const lease = this.hosts.get(host)
    return !this.paused() && (!lease || (!lease.running && lease.viewer === viewer))
  }
  take(host: string, viewer: symbol) {
    const lease = this.hosts.get(host)
    if (!lease || this.paused() || lease.viewer) return false
    lease.interrupted = true
    lease.viewer = viewer
    this.interrupt(host)
    this.release(host)
    this.publish(host)
    return true
  }
  give(host: string, viewer: symbol) {
    const lease = this.hosts.get(host)
    if (!lease || lease.viewer !== viewer || lease.running || this.paused()) return false
    this.release(host)
    this.hosts.delete(host)
    this.publish(host)
    return true
  }
  disconnected(host: string, viewer: symbol) {
    const lease = this.hosts.get(host)
    if (lease?.viewer !== viewer) return
    lease.viewer = undefined
    this.release(host)
    this.publish(host)
  }
  reset(host: string) {
    const lease = this.hosts.get(host)
    if (!lease) return
    lease.interrupted = true
    lease.ended = true
    lease.viewer = undefined
    if (!lease.running) this.hosts.delete(host)
    this.release(host)
    this.publish(host)
  }
  pause() {
    for (const host of this.hosts.keys()) this.reset(host)
  }
  request(host: string, detail: Detail) {
    this.available(host)
    this.hosts.set(host, { detail, running: false, interrupted: true })
    this.interrupt(host)
    this.publish(host)
  }
  begin(host: string, detail: Detail) {
    this.available(host)
    const lease: Lease = { detail, running: true, interrupted: false }
    this.hosts.set(host, lease)
    this.release(host)
    this.publish(host)
    return {
      check: () => {
        if (lease.interrupted || this.paused()) throw conflict()
      },
      end: () => {
        lease.running = false
        if (!lease.interrupted || lease.ended || this.paused()) this.hosts.delete(host)
        this.publish(host)
      },
    }
  }
  status(host: string, viewer?: symbol, width?: number, height?: number) {
    const lease = this.hosts.get(host)
    if (!lease) return { state: 'idle' as const }
    const { point, session, ...detail } = lease.detail
    const state = lease.running
      ? ('ai' as const)
      : !lease.viewer
        ? ('waiting' as const)
        : !viewer || viewer === lease.viewer
          ? ('user' as const)
          : ('other' as const)
    const coords =
      point && width && height && point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height
        ? { x: point.x / width, y: point.y / height }
        : {}
    return { state, ...detail, ...coords, ...(!viewer ? { session } : {}) }
  }
  snapshot() {
    return [...this.hosts.keys()].map((hostId) => ({ hostId, ...this.status(hostId) }))
  }
}
