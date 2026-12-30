import type { DeviceFrameKind, DeviceInput, DeviceStatus } from '@pitter/protocol'
import type { Platform } from './device-errors.js'

export type DeviceViewer = {
  status(s: DeviceStatus): void
  frame(b: Uint8Array): void
  /** Text copied on the device. */
  copied?(text: string): void
  h264?: boolean
  bufferedAmount(): number
}

export type Frame = { kind: DeviceFrameKind; bytes: Uint8Array }

export type ViewerQueue = {
  jpeg: boolean
  asks: number[]
  v: DeviceViewer
  queue: Frame[]
  /** H.264: overflowed, dropping deltas until the next keyframe. */
  dropping: boolean
  timer: ReturnType<typeof setTimeout> | undefined
}

/** Resources to clean up before the session starts again. */
export type Closer = () => void

export type Session = {
  id: string
  hostId: string
  deviceId: string
  platform: Platform
  targetId: string
  localVideo?: { refresh(): void } | undefined
  localInput?: (message: DeviceInput) => Promise<void>
  phone: boolean
  state: DeviceStatus
  viewers: Set<ViewerQueue>
  /** Generation of the start attempt. Raised on cleanup so that late starts and callbacks are dropped. */
  gen: number
  closers: Closer[]
  rotation: number
  closed: boolean
  retryTimer: ReturnType<typeof setTimeout> | undefined
  limitTimer: ReturnType<typeof setTimeout> | undefined
  idleTimer: ReturnType<typeof setTimeout> | undefined
  // Frames to give a new screen right away
  lastJpeg: Frame | undefined
  config: Frame | undefined
  /** The last keyframe and the deltas after it. */
  gop: Frame[]
  /** The gop passed the limit and deltas were dropped (new screens wait for the next keyframe). */
  gopBroken: boolean
  /** Last screen size seen (for iOS, from the received image). Reported when switching to live. */
  size: { width: number; height: number } | undefined
  inputChain: Promise<void>
  physical: boolean
  /** The spot being pressed. When the screen leaves, the finger is lifted. */
  touching: Extract<DeviceInput, { type: 'touch' }> | undefined
}

/** When a start was dropped partway (cleanup or close came first). Does not change the state. */
export class Stale extends Error {}

export type LocalScreen = {
  s: Session
  signal: AbortSignal
  lost: () => void
  live: (input: (m: DeviceInput) => Promise<void>) => void
}

export type DeviceServiceOptions = {
  local: (hostId: string) => boolean
  log: (line: string) => void
  scrcpyJarPath?: string
}

export function setState(s: Session, st: Omit<DeviceStatus, 'type'>): void {
  const live = st.state === 'live'
  s.state = {
    type: 'status',
    ...st,
    ...(live && s.physical ? { physical: true } : {}),
  }
  for (const q of s.viewers) {
    try {
      q.v.status(s.state)
    } catch {
      // A closed screen
    }
  }
}
