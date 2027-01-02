import { snapshotStream } from './snapshot-stream.js'
import type { SnapshotDelta } from '@pitter/protocol'
import { WakeProbe } from '@pitter/app-core/wake-probe'
import { deviceFetch } from './proof.js'
import { ticketSocket } from './ws-ticket.js'
import { iconCache } from './icon-cache.js'
import { withDeadline } from '../request-timeout.js'
import { ApiFailure } from '../api-failure.js'
import {
  needsPhoneGrant,
  phoneMutation,
  UNLOCK_HEADER,
  type ApiError,
  type DiffEncodingOptions,
  type ServerMessage,
} from '@pitter/protocol'
import { createUnlockGate, sendAdmin, type UnlockGate } from '../../admin/unlock.js'
import type { PitterClient } from './types.js'
import { sessionToken } from './auth.js'

// Isolate parse errors without logging sensitive payloads.
export function socketMessage<T>(data: unknown): T | undefined {
  if (typeof data !== 'string') return
  try {
    const message = JSON.parse(data)
    if (typeof message?.type === 'string') return message as T
  } catch {
    // The next frame is independent.
  }
}

export function createTransport(
  base = location.origin,
  token = sessionToken(),
  opts: { onRevoked?: () => void; gate?: UnlockGate; httpOnly?: boolean } = {},
) {
  const gate = opts.gate ?? createUnlockGate(sessionStorage)
  const listeners = new Set<(m: ServerMessage) => void>()
  const disconnects = new Set<() => void>()
  const reconnects = new Set<() => void>()
  const queue: string[] = []
  // Keeps the initial list that arrives before the screen subscribes.
  const initial: ServerMessage[] = []
  let opened = false
  let ws: ReturnType<typeof ticketSocket> | undefined
  let retry = 0

  let timer: ReturnType<typeof setTimeout> | undefined
  const icons = iconCache()
  let disposed = false
  let offline = false
  const cancelRetry = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const wake = new WakeProbe()
  const probe = () => {
    wake.cancel()
    const target = ws
    if (document.hidden || offline || !target || target.readyState !== WebSocket.OPEN) return
    wake.start(target, () => {
      if (ws === target && !document.hidden && target.readyState === WebSocket.OPEN) target.close()
    })
  }
  const pause = () => {
    wake.cancel()
    offline = true
    cancelRetry()
  }
  const resume = () => {
    offline = false
    connect()
    probe()
  }
  const dispose = () => {
    if (disposed) return
    disposed = true
    icons.dispose()
    wake.cancel()
    window.removeEventListener('pageshow', probe)
    document.removeEventListener('visibilitychange', probe)
    cancelRetry()
    window.removeEventListener('offline', pause)
    window.removeEventListener('online', resume)
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null
      ws.close()
      ws = undefined
    }
    initial.length = queue.length = 0
    listeners.clear()
    disconnects.clear()
    reconnects.clear()
  }
  const connect = () => {
    cancelRetry()
    if (disposed || offline || ws) return
    const restore = snapshotStream()
    ws = ticketSocket(base, token, 'ws?delta=1')
    ws.onopen = () => {
      retry = 0
      for (const m of queue.splice(0)) ws?.send(m)
      if (opened) for (const l of reconnects) l()
      opened = true
    }
    ws.onmessage = (e) => {
      const wire = socketMessage<ServerMessage | SnapshotDelta>(e.data)
      if (!wire) return
      const message = restore(wire)
      if (!message) return ws?.close()
      wake.cancel()
      if (message.type === 'connection.alive') return
      if (!token && message.type === 'error' && message.code === 'locked') void gate.ask('unlock')
      if (!listeners.size) initial.push(message)
      for (const l of listeners) l(message)
    }
    ws.onclose = (e) => {
      wake.cancel()
      ws = undefined
      initial.length = 0
      queue.length = 0
      if (opened || retry === 0) for (const l of disconnects) l()
      opened = true
      // If the device was unregistered (4401), reloads to show the registration screen instead of reconnecting.
      if (e.code === 4401) {
        dispose()
        return (opts.onRevoked ?? (() => location.reload()))()
      }
      // Reconnects when the server (same app) comes back up.
      if (disposed || offline) return
      const cap = Math.min(5000, 250 * 2 ** retry++)
      timer = setTimeout(connect, cap * (0.5 + Math.random() / 2))
    }
  }
  if (!opts.httpOnly) {
    window.addEventListener('pageshow', probe)
    document.addEventListener('visibilitychange', probe)
    window.addEventListener('offline', pause)
    window.addEventListener('online', resume)
    connect()
  }

  /** One WS that receives state (JSON) and frames (binary) and sends input. */
  const frameSocket = <Status, Input>(
    path: string,
    query: Record<string, string>,
    handlers: { opened?(): void; status(s: Status): void; frame(b: ArrayBuffer): void; closed(code: number): void },
  ) => {
    const params = new URLSearchParams(query)
    const sock = ticketSocket(base, token, `${path}?${params}`)
    sock.onopen = () => handlers.opened?.()
    sock.binaryType = 'arraybuffer'
    sock.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) return handlers.frame(e.data)
      const message = socketMessage<Status>(e.data)
      if (message) handlers.status(message)
    }
    sock.onclose = (e) => handlers.closed(e.code ?? 1006)
    return {
      // Input before opening is dropped (it is sent only while the screen is live).
      send: (input: Input) => {
        if (sock.readyState === WebSocket.OPEN)
          sock.send(JSON.stringify(token ? input : { ...input, unlockToken: gate.token() }))
      },
      close: () => {
        sock.onopen = sock.onmessage = sock.onclose = null
        sock.close()
      },
    }
  }

  const call = requests(base, token, gate)
  /** An admin request. If locked on a phone, unlocks and sends again. The Mac window is never blocked. */
  const admin = <T>(path: string, init: RequestInit = {}, o: { quiet?: boolean } = {}) =>
    sendAdmin(gate, (headers) => call<T>(path, { ...init, headers }, false), o)

  const encodingQuery = (encoding?: DiffEncodingOptions): Record<string, string> =>
    encoding
      ? {
          ...(encoding.fileEncoding ? { fileEncoding: encoding.fileEncoding } : {}),
          guessFileEncoding: encoding.guessFileEncoding ? '1' : '0',
        }
      : {}
  const q = (params: Record<string, string>) => new URLSearchParams(params).toString()
  const page = (id: string, action = '') => `/api/v1/browser/pages/${encodeURIComponent(id)}${action}`
  const space = (id: string, action = '') => `/api/v1/browser/spaces/${encodeURIComponent(id)}${action}`
  const host = (id: string) => `/api/v1/hosts/${encodeURIComponent(id)}`

  return {
    base,
    token,
    call,
    admin,
    q,
    gate,
    frameSocket,
    icons,
    encodingQuery,
    page,
    space,
    host,
    dispose,
    socket: {
      send: (m) => {
        const sensitive = needsPhoneGrant(m)
        const text = JSON.stringify(!token && sensitive ? { ...m, unlockToken: gate.token() } : m)
        if (ws?.readyState === WebSocket.OPEN) ws.send(text)
        else if (!disposed && !opened && !sensitive) queue.push(text)
      },
      onMessage: (l) => {
        listeners.add(l)
        for (const message of initial.splice(0)) l(message)
        return () => listeners.delete(l)
      },
      retryConnection: resume,
      onDisconnect: (cb) => {
        disconnects.add(cb)
        return () => disconnects.delete(cb)
      },
      onReconnect: (cb) => {
        reconnects.add(cb)
        return () => reconnects.delete(cb)
      },
    } satisfies Pick<PitterClient, 'send' | 'onMessage' | 'onReconnect' | 'onDisconnect' | 'retryConnection'>,
  }
}
export type Transport = ReturnType<typeof createTransport>

function requests(base: string, token: string | undefined, gate: UnlockGate) {
  return <T>(path: string, init: RequestInit = {}, prompt = true): Promise<T> =>
    withDeadline(path, init, async (signal) => {
      const grant = !token && phoneMutation(path, init.method) ? gate.token() : undefined
      const r = await deviceFetch(`${base}${path}`, {
        ...init,
        signal,
        credentials: 'same-origin',
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          'content-type': 'application/json',
          ...(grant ? { [UNLOCK_HEADER]: grant } : {}),
          ...init.headers,
        },
      })
      // Returns undefined for 204 (no body).
      if (r.status === 204) return undefined as T
      const body = (await r.json()) as unknown
      if (!r.ok) {
        const error = new ApiFailure(body as ApiError)
        if (prompt && !token && error.error.code === 'locked' && phoneMutation(path, init.method))
          void gate.ask('unlock')
        throw error
      }
      return body as T
    })
}
