import { errorMessage } from '../api/api-failure.js'
import { type DeviceStatus } from '@pitter/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePitter, type DeviceTab, type PitterStore } from '../api/store.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useI18n } from '../i18n/index.js'
import {
  homeEdge,
  toDevicePoint,
  turnedSize,
  unturnDelta,
  unturnPoint,
  wheelDelta,
  type Size,
  type Turn,
} from './device-input.js'
import {
  browserDeps,
  canDecodeH264,
  createDeviceStream,
  type DeviceStream,
  type DeviceStreamDeps,
} from './device-stream.js'
import { type KeySinkHandle } from './KeySink.js'
import { createWheelGesture, type WheelGesture } from './wheel-gesture.js'

/** The server does not know the session (4404) or the device was unregistered (4401): reconnecting will not help. */
const FINAL_CLOSE = new Set([4404, 4401])
/** Intervals for reopening after the WS drops (ms). When used up (about 30 seconds), disconnected. */
const RETRY_DELAYS = [1000, 2000, 3000, 5000, 5000, 7000, 7000]
/** When the pane is narrower than this, less used buttons go into More. */
const NARROW = 520
const orcaIdOf = (deviceId: string) => deviceId.slice(deviceId.indexOf(':') + 1)
export type DevicePaneProps = {
  store: PitterStore
  tab: DeviceTab
  active: boolean
  mobile?: boolean
  deps?: DeviceStreamDeps
}

function useDeviceSession({ store, tab, active, mobile = false, deps }: DevicePaneProps) {
  const { t } = useI18n()
  const { mobileEmulatorAndroidClipboardSync: syncCopied } = usePitterSettings().settings
  const syncRef = useRef(syncCopied)
  useEffect(() => {
    syncRef.current = syncCopied
  })
  /** Logs are read only from this computer's devices. */
  const local = usePitter(store, (s) => s.hosts.some((h) => h.id === tab.hostId && h.isLocal))
  const resolved = useMemo(() => deps ?? browserDeps(), [deps])
  const unsupported = tab.platform === 'android' && !canDecodeH264(resolved)
  const [status, setStatus] = useState<DeviceStatus>({ type: 'status', state: 'starting' })
  const [openError, setOpenError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const [confirming, setConfirming] = useState(false)
  const [typing, setTyping] = useState(false)
  const [more, setMore] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const [screen, setScreen] = useState<Size>()
  const [stageSize, setStageSize] = useState<Size>()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const keysRef = useRef<KeySinkHandle>(null)
  const streamRef = useRef<DeviceStream | undefined>(undefined)
  const screenRef = useRef<Size | undefined>(undefined)
  const retries = useRef(0)
  const timers = useRef<{ retry?: ReturnType<typeof setTimeout>; notice?: ReturnType<typeof setTimeout> }>({})
  const live = status.state === 'live' && !unsupported && !openError
  const turn: Turn = live ? status.turn : undefined
  const compact = mobile || (stageSize !== undefined && stageSize.width < NARROW)

  // Changes state only when the size changes, to avoid a redraw per image.
  const updateScreen = (next: Size) => {
    const cur = screenRef.current
    if (cur && cur.width === next.width && cur.height === next.height) return
    screenRef.current = next
    setScreen(next)
  }

  const tell = useCallback((code: string) => {
    setNotice(code)
    clearTimeout(timers.current.notice)
    timers.current.notice = setTimeout(() => setNotice(undefined), 3000)
  }, [])

  // Opens a screen session and attaches to the device WS. Reopen and retry take care of resetting the state.
  // A hidden tab closes the WS (the server closes the session 60 seconds after the last screen leaves). Attaches again when shown.
  const { hostId, deviceId } = tab
  useEffect(() => {
    if (unsupported || !active) return
    let alive = true
    let stream: DeviceStream | undefined
    const retryLater = () => {
      const delay = RETRY_DELAYS[retries.current++]
      if (delay === undefined) return setStatus({ type: 'status', state: 'disconnected' })
      setStatus({ type: 'status', state: 'reconnecting' })
      clearTimeout(timers.current.retry)
      timers.current.retry = setTimeout(() => setEpoch((e) => e + 1), delay)
    }
    store.openDeviceSession({ hostId, deviceId }, { phone: mobile }).then(
      (session) => {
        if (!alive) return
        stream = createDeviceStream({
          connect: (h) => store.client.devices.connect(session, h),
          deps: resolved,
          jpeg: tab.platform === 'ios',
          sink: {
            status: (s) => {
              if (s.state === 'live') retries.current = 0
              if (s.width && s.height) updateScreen({ width: s.width, height: s.height })
              setStatus(s)
            },
            notice: tell,
            copied: (text) => {
              // Does not overwrite what was copied in another app while that app is in use.
              if (mobile || !syncRef.current || !document.hasFocus()) return
              navigator.clipboard?.writeText(text).then(
                () => tell('copied'),
                () => undefined,
              )
            },
            draw: (image, width, height) => {
              const canvas = canvasRef.current
              if (!canvas) return
              if (canvas.width !== width) canvas.width = width
              if (canvas.height !== height) canvas.height = height
              canvas.getContext('2d')?.drawImage(image, 0, 0)
              updateScreen({ width, height })
            },
            closed: (code) => {
              if (FINAL_CLOSE.has(code)) setStatus({ type: 'status', state: 'disconnected' })
              else retryLater()
            },
          },
        })
        streamRef.current = stream
      },
      (e: unknown) => {
        if (!alive) return
        // If the server cannot be reached while reconnecting, tries again shortly.
        if (retries.current > 0) return retryLater()
        setOpenError(errorMessage(e))
        setStatus({ type: 'status', state: 'error' })
      },
    )
    return () => {
      alive = false
      stream?.close()
      streamRef.current = undefined
    }
  }, [store, hostId, deviceId, mobile, resolved, unsupported, active, epoch, tell, tab.platform])

  useEffect(
    () => () => {
      clearTimeout(timers.current.retry)
      clearTimeout(timers.current.notice)
    },
    [],
  )

  // Measures the pane and fits the device frame inside it at its ratio.
  useEffect(() => {
    const el = stageRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const reopen = () => {
    clearTimeout(timers.current.retry)
    retries.current = 0
    setOpenError(undefined)
    setStatus({ type: 'status', state: 'starting' })
    setEpoch((e) => e + 1)
  }
  const send = useCallback((input: Parameters<DeviceStream['send']>[0]) => streamRef.current?.send(input), [])

  return {
    store,
    tab,
    active,
    mobile,
    t,
    local,
    unsupported,
    status,
    openError,
    notice,
    copied,
    setCopied,
    confirming,
    setConfirming,
    typing,
    setTyping,
    more,
    setMore,
    screen,
    stageSize,
    canvasRef,
    stageRef,
    keysRef,
    screenRef,
    live,
    turn,
    compact,
    reopen,
    send,
  }
}

export function useDevicePane(props: DevicePaneProps) {
  const base = useDeviceSession(props)
  const { store, tab, mobile, setCopied, setConfirming, canvasRef, keysRef, screenRef, live, turn, send } = base
  // ── Input ──
  const wheel = useRef<WheelGesture | undefined>(undefined)
  useEffect(() => {
    const gesture = createWheelGesture((phase, p) => send({ type: 'touch', phase, ...p }))
    wheel.current = gesture
    return () => gesture.cancel()
  }, [send])
  // The pointer being held (only one; a second finger on a phone is ignored).
  const pointer = useRef<{ id: number; edge?: 1 | 2 | 3 | 4 } | undefined>(undefined)
  /** The position on screen (relative to the image rotated upright). */
  const geometry = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const r = canvas.getBoundingClientRect()
    const box = { width: r.width, height: r.height }
    const image = screenRef.current ? turnedSize(screenRef.current, turn) : box
    return { box, image, px: clientX - r.left, py: clientY - r.top }
  }
  const onPointer = (phase: 'begin' | 'move' | 'end', e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase === 'begin' ? pointer.current !== undefined : pointer.current?.id !== e.pointerId) return
    // Forgets the drag when not live (so it does not send a move without begin once live again).
    if (!live) {
      pointer.current = undefined
      return
    }
    if (phase === 'begin') {
      if (e.button !== 0) return
      wheel.current?.cancel()
      // On phones, focus is given only by the keyboard button so the keyboard does not appear on every press.
      if (!mobile) keysRef.current?.focus()
      keysRef.current?.clear()
    }
    const g = geometry(e.clientX, e.clientY)
    if (!g) return
    // A press starts only inside the screen. Drags and releases continue along the edge even outside.
    const shown = toDevicePoint(g.box, g.image, g.px, g.py, phase !== 'begin')
    if (!shown) return
    e.preventDefault()
    if (phase === 'begin') {
      const edge = tab.platform === 'ios' ? homeEdge(shown, turn) : undefined
      pointer.current = { id: e.pointerId, ...(edge ? { edge } : {}) }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    const edge = pointer.current?.edge
    if (phase === 'end') pointer.current = undefined
    send({ type: 'touch', phase, ...unturnPoint(shown, turn), ...(edge ? { edge } : {}) })
  }
  // The wheel is sent as a one-finger drag.
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!live || pointer.current !== undefined) return
    const g = geometry(e.clientX, e.clientY)
    const at = g && toDevicePoint(g.box, g.image, g.px, g.py, false)
    if (!at) return
    const d = wheelDelta(g.box, g.image, e)
    // For the content to move in the wheel's direction, the finger goes the opposite way.
    wheel.current?.roll(unturnPoint(at, turn), unturnDelta({ x: -d.x, y: -d.y }, turn))
  }
  const copyId = () => {
    void navigator.clipboard?.writeText(orcaIdOf(tab.deviceId)).then(
      () => setCopied(true),
      () => setCopied(false),
    )
  }
  const shutdown = () => {
    setConfirming(false)
    void store.shutdownDevice(tab).catch(() => undefined)
  }

  return { ...base, onPointer, onWheel, copyId, shutdown }
}

export type DevicePaneModel = ReturnType<typeof useDevicePane>
