import { TicketSocket } from '@pitter/app-core/ticket-socket'
import { renderHook, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { createPitterStore } from '../src/api/store.js'
import { useBoot, type Boot } from '../src/api/use-boot.js'
import { afterEach, expect, test, vi } from 'vitest'
import { createHttpClient } from '../src/api/client.js'

let issued = 0
vi.mock('../src/api/client/proof.js', () => ({
  deviceFetch: (url: string, init: RequestInit) => {
    if (url.endsWith('/ws-ticket'))
      return Promise.resolve({ ok: true, json: async () => ({ ticket: 'short' + ++issued }) })
    return fetch(url, init)
  },
}))
const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

// Imitates a socket to check the behavior per close code.
class FakeSocket {
  static all: FakeSocket[] = []
  onopen?: () => void
  static readonly OPEN = 1
  readyState = 0
  sent: string[] = []
  onmessage?: (e: { data: string | ArrayBuffer }) => void
  onclose?: ((e: { code: number }) => void) | null
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
  }
  send(text: string) {
    this.sent.push(text)
  }
  close = vi.fn()
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  issued = 0
  FakeSocket.all = []
})

test('when closed because the device was unregistered (4401), calls onRevoked instead of reconnecting', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const revoked = vi.fn()
  createHttpClient('https://mac.ts.net:47843', '', { onRevoked: revoked })
  await flush()
  expect(FakeSocket.all).toHaveLength(1)
  FakeSocket.all[0]!.onclose?.({ code: 4401 })
  window.dispatchEvent(new Event('online'))
  await flush()
  vi.advanceTimersByTime(10_000)
  await flush()
  expect(FakeSocket.all).toHaveLength(1)
  expect(revoked).toHaveBeenCalledOnce()
})

test('reconnects when closed for other reasons', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const revoked = vi.fn()
  createHttpClient('https://mac.ts.net:47843', '', { onRevoked: revoked })
  await flush()
  FakeSocket.all[0]!.onclose?.({ code: 1006 })
  vi.advanceTimersByTime(1000)
  await flush()
  expect(FakeSocket.all).toHaveLength(2)
  expect(revoked).not.toHaveBeenCalled()
})

test('opens the screen connection with a device id and one-use ticket, and separates state, frames and close', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://mac.ts.net:47843', 'a b')
  await flush()
  const h = { status: vi.fn(), frame: vi.fn(), closed: vi.fn() }
  const conn = client.screen.connect('m/1', h)
  await flush()
  const sock = FakeSocket.all[1]!
  expect(sock.url).toBe('wss://mac.ts.net:47843/api/v1/screen-ws?host=m%2F1&ticket=short2')
  // Input before opening is dropped.
  conn.send({ type: 'release' })
  sock.readyState = FakeSocket.OPEN
  conn.send({ type: 'ack', frames: 3 })
  expect(sock.sent).toEqual(['{"type":"ack","frames":3}'])
  sock.onmessage?.({ data: '{"type":"status","state":"live"}' })
  expect(h.status).toHaveBeenCalledWith({ type: 'status', state: 'live' })
  const bytes = new ArrayBuffer(16)
  sock.onmessage?.({ data: bytes })
  expect(h.frame).toHaveBeenCalledWith(bytes)
  sock.onclose?.({ code: 4403 })
  expect(h.closed).toHaveBeenCalledWith(4403)
  // Closing it oneself is not reported.
  conn.close()
  expect(sock.onclose).toBeNull()
})
test('does not replay offline input after a socket closes', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://example.test', '')
  await flush()
  const lost = vi.fn()
  client.onDisconnect?.(lost)
  const first = FakeSocket.all[0]!
  first.onopen?.()
  first.onclose?.({ code: 1006 })
  client.send({ v: 1, type: 'agent.send', hostId: 'h', sessionId: 's', text: 'late' })
  vi.advanceTimersByTime(300)
  await flush()
  const next = FakeSocket.all[1]!
  const sent = vi.spyOn(next, 'send')
  next.onopen?.()
  expect(lost).toHaveBeenCalledOnce()
  expect(sent).not.toHaveBeenCalled()
})

test('delivers the initial session snapshot even when React subscribes late', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://example.test', '')
  await flush()
  const message = { v: 1, type: 'agents.changed', hostId: 'h', sessions: [], available: [] }
  FakeSocket.all[0]!.onmessage?.({ data: JSON.stringify(message) })
  const receive = vi.fn()
  client.onMessage(receive)
  expect(receive).toHaveBeenCalledWith(message)
})

test('the simulator and browser screens state what they can do in the address', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://mac.ts.net:47843', '')
  await flush()
  client.devices.connect('s1', { status: vi.fn(), frame: vi.fn(), closed: vi.fn() })
  client.browser.watch('sp_a-p1', { opened: vi.fn(), message: vi.fn(), frame: vi.fn(), closed: vi.fn() })
  await flush()
  expect(FakeSocket.all.slice(1).map((x) => x.url.split('/api/v1/')[1])).toEqual([
    'device-ws?session=s1&h264=1&ticket=short2',
    'browser-ws?page=sp_a-p1&cursor=1&ticket=short3',
  ])
})

test('bounds ordinary requests and keeps caller cancellation and longer interactive deadlines', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const signals: (AbortSignal | null | undefined)[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    signals.push(init.signal)
    return { ok: true, json: async () => ({ element: null }) }
  })
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const client = createHttpClient('https://example.test', '')
  await flush()
  await client.listHosts()
  expect(signals[0]).toBeInstanceOf(AbortSignal)
  expect(timeout).toHaveBeenLastCalledWith(30_000)
  const cancel = new AbortController()
  await client.browser.pick('page', cancel.signal)
  expect(timeout.mock.calls.at(-1)![0]).toBeGreaterThan(180_000)
  expect(signals[1]).not.toBe(cancel.signal)
  cancel.abort()
  expect(signals[1]?.aborted).toBe(true)
  client.dispose()
})

test('pauses retries offline, reconnects once online and cancels pending retries on disposal', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://example.test', '')
  await flush()
  FakeSocket.all[0]!.onclose?.({ code: 1006 })
  window.dispatchEvent(new Event('offline'))
  vi.advanceTimersByTime(10_000)
  await flush()
  expect(FakeSocket.all).toHaveLength(1)
  window.dispatchEvent(new Event('online'))
  await flush()
  window.dispatchEvent(new Event('online'))
  await flush()
  expect(FakeSocket.all).toHaveLength(2)
  FakeSocket.all[1]!.onclose?.({ code: 1006 })
  expect(vi.getTimerCount()).toBe(1)
  client.dispose()
  expect(vi.getTimerCount()).toBe(0)
  window.dispatchEvent(new Event('online'))
  await flush()
  vi.advanceTimersByTime(10_000)
  await flush()
  expect(FakeSocket.all).toHaveLength(2)
})

test('jitter spreads retries within the backoff window and disposal closes the active socket', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const client = createHttpClient('https://example.test', '')
  await flush()
  FakeSocket.all[0]!.onclose?.({ code: 1006 })
  vi.advanceTimersByTime(124)
  await flush()
  expect(FakeSocket.all).toHaveLength(1)
  vi.advanceTimersByTime(1)
  await flush()
  expect(FakeSocket.all).toHaveLength(2)
  const active = FakeSocket.all[1]!
  client.dispose()
  client.dispose()
  expect(active.close).toHaveBeenCalledOnce()
  expect(active.onclose).toBeNull()
})

test('the caller can stop a body read without AbortSignal.any and the listener is removed', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('AbortSignal', { timeout: AbortSignal.timeout.bind(AbortSignal) })
  const cancel = new AbortController()
  const off = vi.spyOn(cancel.signal, 'removeEventListener')
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => ({
    ok: true,
    json: async () => {
      cancel.abort()
      init.signal!.throwIfAborted()
    },
  }))
  const client = createHttpClient('https://example.test', '')
  await flush()
  await expect(client.files.find('host', 'tree', 'query', cancel.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(off).toHaveBeenCalledOnce()
  client.dispose()
})

test('video timeline and placement get one minute while cues keep the default deadline', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('fetch', async () => Response.json({}))
  const client = createHttpClient('https://example.test', '')
  await flush()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockClear()
  await client.video.timeline('job', {})
  await client.video.place('job', { revision: 'a'.repeat(64), scene: 0, from: 0, fit: 'cover' })
  await client.video.cues('job')
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([60_000, 60_000, 30_000])
  client.dispose()
})

test('mail sign-in and multipart reads outlast the IMAP idle timeout, while the inbox uses the default', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('fetch', async () => Response.json({}))
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const client = createHttpClient('https://example.test', '')
  await flush()
  await client.mail.update('account', {})
  await client.mail.open('message', true)
  await client.mail.page({})
  expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([30_000, 600_000, 600_000, 30_000])
  client.dispose()
})

test('StrictMode disposes the discarded boot and unmount closes the surviving connection', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const load = async (): Promise<Boot> => ({
    kind: 'ready',
    store: createPitterStore(createHttpClient('https://example.test', '')),
    who: { kind: 'local' },
  })
  const { result, unmount } = renderHook(() => useBoot(load), { wrapper: StrictMode })
  await waitFor(() => expect(result.current.state.kind).toBe('ready'))
  expect(issued).toBe(2)
  expect(FakeSocket.all).toHaveLength(1)
  expect(FakeSocket.all[0]!.url).toContain('ticket=short2')
  expect(FakeSocket.all[0]!.close).not.toHaveBeenCalled()
  unmount()
  expect(FakeSocket.all[0]!.close).toHaveBeenCalledOnce()
})

test('a deadline stops a stalled request even with a live caller signal and does not retry it', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const deadline = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  const fetch = vi.fn((_url: string, init: RequestInit) => {
    const signal = init.signal!
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  })
  vi.stubGlobal('fetch', fetch)
  const client = createHttpClient('https://example.test', '')
  await flush()
  const caller = new AbortController()
  const result = client.linkPreview('host', 'https://example.test', caller.signal)
  deadline.abort(new DOMException('Timed out', 'TimeoutError'))
  await expect(result).rejects.toMatchObject({ name: 'TimeoutError' })
  expect(caller.signal.aborted).toBe(false)
  expect(fetch).toHaveBeenCalledOnce()
  client.dispose()
})

test('drops malformed socket messages and still delivers events and binary frames', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://example.test', '')
  await flush()
  const first = vi.fn()
  const second = vi.fn()
  const screen = { status: vi.fn(), frame: vi.fn(), closed: vi.fn() }
  const browser = { opened: vi.fn(), message: vi.fn(), frame: vi.fn(), closed: vi.fn() }
  client.screen.connect('host', screen)
  client.browser.watch('page', browser)
  await flush()
  const [main, display, page] = FakeSocket.all
  for (const socket of FakeSocket.all) {
    for (const data of ['{', 'null', '{}']) socket.onmessage?.({ data })
  }
  client.onMessage(first)
  client.onMessage(second)
  const event = { v: 1, type: 'agents.changed', hostId: 'h', sessions: [], available: [] }
  main!.onmessage?.({ data: JSON.stringify(event) })
  expect(first.mock.calls).toEqual([[event]])
  expect(second.mock.calls).toEqual([[event]])
  const bytes = new ArrayBuffer(4)
  display!.onmessage?.({ data: '{"type":"status","state":"live"}' })
  display!.onmessage?.({ data: bytes })
  page!.onmessage?.({ data: '{"type":"notice","code":"file"}' })
  page!.onmessage?.({ data: bytes })
  expect(screen.status.mock.calls).toEqual([[{ type: 'status', state: 'live' }]])
  expect(browser.message.mock.calls).toEqual([[{ type: 'notice', code: 'file' }]])
  expect(screen.frame).toHaveBeenCalledWith(bytes)
  expect(browser.frame).toHaveBeenCalledWith(bytes)
  client.dispose()
})

test('probes on wake, keeps a responsive socket and closes only an unresponsive socket without replay', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://unit.invalid', '')
  await flush()
  const socket = FakeSocket.all[0]!
  socket.readyState = FakeSocket.OPEN
  socket.onopen?.()
  window.dispatchEvent(new Event('pageshow'))
  expect(socket.sent).toEqual([JSON.stringify({ v: 1, type: 'connection.probe' })])
  socket.onmessage?.({ data: JSON.stringify({ v: 1, type: 'connection.alive' }) })
  vi.advanceTimersByTime(15000)
  await flush()
  expect(socket.close).not.toHaveBeenCalled()
  window.dispatchEvent(new Event('pageshow'))
  vi.advanceTimersByTime(15000)
  await flush()
  expect(socket.close).toHaveBeenCalledOnce()
  socket.onclose?.({ code: 1006 })
  vi.advanceTimersByTime(1000)
  await flush()
  expect(FakeSocket.all[1]!.sent).toEqual([])
  client.dispose()
})

test('ticket exchange rejects early sends without buffering stale input', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const socket = new TicketSocket(
    'https://unit.invalid',
    'ws',
    async () => 'ticket',
    () => false,
  )
  expect(socket.readyState).toBe(0)
  expect(() => socket.send('early')).toThrow(expect.objectContaining({ name: 'InvalidStateError' }))
  await flush()
  const ws = FakeSocket.all[0]!
  ws.readyState = FakeSocket.OPEN
  ws.onopen?.()
  socket.send('live')
  expect(ws.sent).toEqual(['live'])
  socket.close()
})

test('closing during ticket exchange prevents a late socket', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const socket = new TicketSocket(
    'https://unit.invalid',
    'ws',
    async () => 'ticket',
    () => false,
  )
  socket.close()
  await flush()
  expect(socket.readyState).toBe(3)
  expect(FakeSocket.all).toEqual([])
})

test('delta screens restore changes before notification and reconnect on a version gap', async () => {
  vi.stubGlobal('WebSocket', FakeSocket)
  const client = createHttpClient('https://example.test', '')
  await flush()
  const socket = FakeSocket.all[0]!
  const receive = vi.fn()
  client.onMessage(receive)
  const push = (message: unknown) => socket.onmessage?.({ data: JSON.stringify(message) })
  push({ v: 1, type: 'tickets.changed', tickets: [{ id: 'a' }, { id: 'b' }] })
  const delta = { v: 1, type: 'snapshot.delta', stream: 'tickets.changed', version: 1, tickets: [[1, 1], { id: 'c' }] }
  push(delta)
  expect(receive).toHaveBeenLastCalledWith({ v: 1, type: 'tickets.changed', tickets: [{ id: 'b' }, { id: 'c' }] })
  push({ ...delta, version: 3 })
  expect(socket.close).toHaveBeenCalledOnce()
  expect(receive).toHaveBeenCalledTimes(2)
})
