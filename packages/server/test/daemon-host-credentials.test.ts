import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import type { Store } from '../src/storage/store.js'

const attempts: { url: string; headers: Record<string, string>; socket: EventEmitter }[] = []

vi.mock('ws', () => ({
  default: class extends EventEmitter {
    constructor(url: string, options: { headers: Record<string, string> }) {
      super()
      attempts.push({ url, headers: { ...options.headers }, socket: this })
    }

    terminate() {
      this.emit('close', 1006)
    }
  },
}))

test('each daemon receives only its own bearer token on initial connection and independent retries', () => {
  const a = { hostId: 'a', address: 'a.invalid', port: 4101, token: 'mock-alpha' }
  const b = { hostId: 'b', address: 'b.invalid', port: 4102, token: 'mock-beta' }
  const store = { daemons: { list: () => [a, b] } } as unknown as Store
  const links = new DaemonLinks(store, vi.fn())

  function accept(host: typeof a) {
    const url = `ws://${host.address}:${host.port}/v1/ws`
    const index = attempts.findIndex((attempt) => attempt.url === url)
    expect(index).toBeGreaterThanOrEqual(0)
    const attempt = attempts.splice(index, 1)[0]!
    expect(attempt.headers).toEqual({ authorization: `Bearer ${host.token}` })
    attempt.socket.emit('open')
    attempt.socket.emit('message', JSON.stringify({ type: 'hello', v: 1, platform: 'linux', sessions: [] }))
    expect(links.get(host.hostId)?.state).toBe('connected')
    return attempt.socket
  }

  vi.useFakeTimers()
  try {
    links.start()
    expect(attempts).toHaveLength(2)
    const firstA = accept(a)
    const firstB = accept(b)
    for (const [host, socket, peer] of [
      [a, firstA, b],
      [b, firstB, a],
    ] as const) {
      socket.emit('close', 1006)
      expect(links.get(host.hostId)?.state).toBe('disconnected')
      expect(links.get(peer.hostId)?.state).toBe('connected')
      vi.advanceTimersToNextTimer()
      expect(attempts).toHaveLength(1)
      accept(host)
    }
  } finally {
    links.stop()
    vi.useRealTimers()
    attempts.length = 0
  }
})
