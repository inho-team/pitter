import { phoneFrame, type CheckFrame } from '../shared/phone-frame.js'
import type { ComputerControl } from './computer-control.js'
import { CLOSE } from '@pitter/daemon/protocol'
import { SCREEN_CLOSE, ScreenInput, ScreenStatus } from '@pitter/protocol'
import type { RawData, WebSocket } from 'ws'

const PING_MS = 5000
/** After this many missed answers in a row, treat it as disconnected. */
const MAX_MISSED = 2

/**
 * Joins a viewer to the daemon. The server handles control transfers and strips
 * phone credentials. Acks and releases still pass through while input is locked.
 */
export function screenSocket(
  ws: WebSocket,
  open: () => WebSocket | undefined,
  isRevoked: () => boolean,
  pingMs = PING_MS,
  computer?: ComputerControl,
  host = '',
  check?: CheckFrame,
): void {
  // A close follows errors such as an oversized message.
  ws.on('error', () => undefined)
  const daemon = open()
  if (!daemon) return ws.close(SCREEN_CLOSE.unavailable)
  const usable = () => ws.readyState === ws.OPEN && !isRevoked()

  const release = () => {
    if (daemon.readyState === daemon.OPEN) daemon.send(JSON.stringify({ type: 'release' }))
  }
  const viewer = Symbol()
  let status: ScreenStatus | undefined
  const sendState = () => {
    if (!status || !usable()) return
    const control = computer?.control.status(host, viewer, status.width, status.height)
    const updated = {
      ...status,
      ...(computer?.isPaused() ? { canControl: false } : {}),
      ...(control && control.state !== 'idle' ? { control } : {}),
    }
    ws.send(JSON.stringify(updated))
  }
  const changed = (id: string) => {
    if (id === host) sendState()
  }
  const releaseHost = (id: string) => {
    if (id === host) release()
  }
  computer?.on('release-input', releaseHost)
  computer?.on('control', changed)
  computer?.on('pause', release)
  computer?.on('computer', sendState)
  let missed = 0
  for (const heard of ['pong', 'message']) ws.on(heard, () => (missed = 0))
  // The daemon measures only as far as this server. A web client that vanished silently must be cut here so that held keys are released.
  const pings = setInterval(() => {
    if (missed >= MAX_MISSED) return ws.terminate()
    missed++
    ws.ping()
  }, pingMs)
  ws.once('close', () => {
    computer?.off('pause', release)
    computer?.off('computer', sendState)
    computer?.off('control', changed)
    computer?.off('release-input', releaseHost)
    computer?.control.disconnected(host, viewer)
    clearInterval(pings)
    daemon.terminate()
  })
  function transfer(type: 'takeover' | 'handover') {
    if (status?.state !== 'live' || !status.canControl || !computer) return
    if (type === 'takeover') computer.control.take(host, viewer)
    else computer.control.give(host, viewer)
  }
  ws.on('message', (raw, binary) => {
    if (binary || !usable() || daemon.readyState !== daemon.OPEN) return
    const frame = screenFrame(raw)
    if (!frame) return
    const { data, token } = frame
    if (data.type !== 'release' && data.type !== 'ack') {
      if (computer?.isPaused()) return
      if (check && !check(token)) return release()
      if (data.type === 'takeover' || data.type === 'handover') return transfer(data.type)
      if (computer && !computer.control.input(host, viewer)) return
    }
    daemon.send(JSON.stringify(data))
  })

  /** The only text the daemon sends is state. */
  let refused: number | undefined
  daemon.on('message', (data, binary) => {
    if (binary) {
      if (usable()) ws.send(data, { binary })
      return
    }
    try {
      status = ScreenStatus.safeParse(JSON.parse(String(data))).data
      if (status) delete status.control
    } catch {
      status = undefined
    }
    if (!status || status.state !== 'live' || !status.canControl) computer?.control.disconnected(host, viewer)
    sendState()
  })
  // Browsers cannot see pings. The web knows from the repeated state that everything up to the daemon is alive.
  daemon.on('ping', sendState)
  // When this event is handled, ws does not disconnect by itself. Disconnecting brings a close.
  daemon.on('unexpected-response', (_req, res) => {
    refused = res.statusCode
    daemon.terminate()
  })
  // The reason is decided at close. The error text contains the address.
  daemon.on('error', () => undefined)
  daemon.once('close', (code) => ws.close(closeCode(refused ?? code)))
}

/** Turns the HTTP status with which the daemon refused, or its close code, into the code sent to the web. */
function closeCode(why: number): number {
  if (why === 403 || why === SCREEN_CLOSE.disabled) return SCREEN_CLOSE.disabled
  // 4401 from the daemon means this server's registration was revoked. Passed on as is, the phone would think its own registration was revoked.
  if (why === 401 || why === 404 || why === CLOSE.revoked) return SCREEN_CLOSE.unavailable
  return SCREEN_CLOSE.retry
}

function screenFrame(raw: RawData) {
  try {
    const frame = phoneFrame(raw)
    const data = ScreenInput.safeParse(frame.data).data
    return data && { data, token: frame.token }
  } catch {
    return undefined
  }
}
