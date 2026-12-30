import { reconnectScreen } from './device-reconnect.js'
import { HostNotFound } from '../shared/errors.js'
import { randomUUID } from 'node:crypto'
import type { DeviceInput, DeviceListResponse, DeviceStatus } from '@pitter/protocol'
import { clientMessage, DeviceError, DeviceSessionNotFound, errorKind, parseDeviceId } from './device-errors.js'
import { flush } from './device-frames.js'
import { listLocal, shutdownLocal } from './local-devices.js'
import { startLocal } from './local-screen.js'
import {
  setState,
  Stale,
  type DeviceServiceOptions,
  type DeviceViewer,
  type Session,
  type ViewerQueue,
} from './device-session.js'

/** From the last screen leaving to closing the session (ms). */
export const IDLE_CLOSE_MS = 60_000
export class DeviceService {
  private readonly sessions = new Map<string, Session>()
  private readonly byDevice = new Map<string, Session>()
  constructor(private readonly opts: DeviceServiceOptions) {}

  private requireLocal(hostId: string) {
    if (!this.opts.local(hostId)) throw new HostNotFound(hostId)
  }

  async list(hostId: string): Promise<DeviceListResponse> {
    this.requireLocal(hostId)
    return listLocal(hostId)
  }

  // ── Sessions ──

  /** Opens a device screen session (or returns the existing one). The start continues in the background, and the state is reported to the screens. */
  async open(hostId: string, deviceId: string, phone: boolean): Promise<string> {
    const { platform, targetId } = parseDeviceId(deviceId)
    this.requireLocal(hostId)
    const key = `${hostId}\u0000${deviceId}`
    const cur = this.byDevice.get(key)
    if (cur && !cur.closed) {
      if (cur.state.state !== 'disconnected' && cur.state.state !== 'error') return cur.id
      this.closeSession(cur)
    }
    const s: Session = {
      id: randomUUID(),
      hostId,
      deviceId,
      platform,
      targetId,
      phone,
      state: { type: 'status', state: 'starting' },
      viewers: new Set(),
      gen: 0,
      closers: [],
      rotation: 0,
      closed: false,
      idleTimer: undefined,
      retryTimer: undefined,
      limitTimer: undefined,
      lastJpeg: undefined,
      config: undefined,
      gop: [],
      gopBroken: false,
      size: undefined,
      inputChain: Promise.resolve(),
      physical: false,
      touching: undefined,
    }
    this.sessions.set(s.id, s)
    this.byDevice.set(key, s)
    // If no screen attaches, this session closes as idle too.
    this.armIdle(s)
    void this.begin(s)
    return s.id
  }

  /** Attaches a screen. Sends the current state and frames it can draw right away. Detach with the returned function. */
  attachViewer(sessionId: string, viewer: DeviceViewer): () => void {
    const s = this.sessions.get(sessionId)
    if (!s || s.closed) throw new DeviceSessionNotFound()
    const q: ViewerQueue = {
      v: viewer,
      jpeg: s.platform === 'ios' && !viewer.h264,
      asks: [],
      queue: [],
      dropping: false,
      timer: undefined,
    }
    s.viewers.add(q)
    clearTimeout(s.idleTimer)
    s.idleTimer = undefined
    viewer.status(s.state)
    if (s.platform === 'ios' && (q.jpeg || !s.config)) {
      if (s.lastJpeg) q.queue.push(s.lastJpeg)
    } else {
      // On a still screen, keyframes are seconds apart, so give a new screen the last config, keyframe and deltas right away.
      if (s.config) q.queue.push(s.config)
      q.queue.push(...s.gop)
      q.dropping = s.gopBroken
      if (q.dropping) s.localVideo?.refresh()
    }
    flush(q)
    return () => {
      if (!s.viewers.delete(q)) return
      clearTimeout(q.timer)
      if (s.closed) return
      if (s.viewers.size > 0) return
      // If the tab closes mid-drag, the finger would stay pressed on the device.
      if (s.touching) void this.input(s.id, { ...s.touching, phase: 'end' }).catch(() => undefined)
      this.armIdle(s)
    }
  }

  want(id: string, viewer: DeviceViewer, what: 'key' | 'jpeg') {
    const s = this.sessions.get(id)
    if (!s || s.platform !== 'ios') return
    const q = [...s.viewers].find((q) => q.v === viewer)
    if (!q || q.jpeg) return
    if (what === 'key') {
      const now = Date.now()
      q.asks = q.asks.filter((at) => now - at < 10000)
      q.asks.push(now)
      if (q.asks.length <= 3) return s.localVideo?.refresh()
    }
    q.jpeg = true
    q.dropping = false
    q.queue = s.lastJpeg ? [s.lastJpeg] : []
    flush(q)
  }

  /** The session's current state (undefined if none). */
  status(sessionId: string): DeviceStatus | undefined {
    const s = this.sessions.get(sessionId)
    return s && !s.closed ? s.state : undefined
  }

  async input(sessionId: string, m: DeviceInput): Promise<void> {
    const s = this.sessions.get(sessionId)
    if (!s || s.closed) throw new DeviceSessionNotFound()
    // Input while attaching or disconnected is dropped (so it does not press the wrong place after reattaching).
    if (s.state.state !== 'live') return
    if (m.type === 'touch') s.touching = m.phase === 'end' ? undefined : m
    if (s.localInput) return s.localInput(m)
  }

  async shutdown(hostId: string, deviceId: string): Promise<void> {
    this.requireLocal(hostId)
    const { platform, targetId } = parseDeviceId(deviceId)
    const cur = this.byDevice.get(`${hostId}\u0000${deviceId}`)
    await shutdownLocal(platform, targetId)
    if (cur) this.closeSession(cur)
  }

  closeAll(): void {
    for (const s of this.sessions.values()) this.closeSession(s)
  }

  // ── State and timers ──

  private armIdle(s: Session): void {
    clearTimeout(s.idleTimer)
    s.idleTimer = setTimeout(() => this.closeSession(s), IDLE_CLOSE_MS)
    s.idleTimer.unref?.()
  }

  private closeSession(s: Session): void {
    if (s.closed) return
    s.closed = true
    clearTimeout(s.retryTimer)
    clearTimeout(s.limitTimer)
    clearTimeout(s.idleTimer)
    this.teardown(s)
    this.sessions.delete(s.id)
    const key = `${s.hostId}\u0000${s.deviceId}`
    if (this.byDevice.get(key) === s) this.byDevice.delete(key)
    if (s.state.state !== 'disconnected' && s.state.state !== 'error') setState(s, { state: 'disconnected' })
    for (const q of s.viewers) clearTimeout(q.timer)
  }

  /** Closes all current connection resources and empties queues and caches. Later callbacks are dropped by generation. */
  private teardown(s: Session): void {
    s.gen++
    for (const c of s.closers.splice(0).reverse()) {
      try {
        c()
      } catch {
        // Already closed
      }
    }
    s.localVideo = undefined
    s.localInput = undefined
    s.touching = undefined
    s.lastJpeg = undefined
    s.config = undefined
    s.gop = []
    s.gopBroken = false
    s.size = undefined
    for (const q of s.viewers) {
      q.queue = []
      q.dropping = false
    }
  }

  private lost(s: Session, gen: number): void {
    if (s.closed || gen !== s.gen) return
    this.teardown(s)
    if (s.platform === 'ios' && s.state.state === 'live')
      return reconnectScreen(
        s,
        () => this.start(s),
        () => this.teardown(s),
        this.opts.log,
      )
    this.opts.log(`device screen ended: ${s.platform}`)
    setState(s, { state: 'disconnected' })
  }

  private start(s: Session) {
    const gen = s.gen
    return startLocal(s, () => this.lost(s, gen), this.opts.scrcpyJarPath)
  }

  private async begin(s: Session): Promise<void> {
    try {
      await this.start(s)
    } catch (e) {
      if (e instanceof Stale || s.closed) return
      this.teardown(s)
      const code = e instanceof DeviceError ? e.code : 'open_failed'
      this.opts.log(`could not open device screen: ${s.platform} ${code} (${errorKind(e)})`)
      setState(s, { state: 'error', code, message: clientMessage(code) })
    }
  }
}
