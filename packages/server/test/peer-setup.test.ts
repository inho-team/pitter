import { expect, test, vi, afterEach } from 'vitest'
import { PeerSetup } from '../src/remote/peer-setup.js'

const first = '00000000-0000-4000-8000-000000000001'
const bridge = '00000000-0000-4000-8000-000000000002'
const last = '00000000-0000-4000-8000-000000000003'
function setup() {
  const a = new PeerSetup(first, 'https://a.test.ts.net', (id) => id === bridge)
  const b = new PeerSetup(bridge, 'https://b.test.ts.net', (id) => id === first || id === last)
  const c = new PeerSetup(last, 'https://c.test.ts.net', (id) => id === bridge)
  const connect = vi.fn(async () => {})
  b.receive(first, a.send(bridge), connect)
  c.receive(bridge, b.send(last), connect)
  b.receive(last, c.send(bridge), connect)
  const message = b.send(first)
  expect(message.introductions).toHaveLength(1)
  return { a, b, c, connect, message, code: message.introductions[0]!.code }
}
afterEach(() => {
  vi.useRealTimers()
})
test('an invitation can be claimed once, only by its intended computer and only during setup', () => {
  const { a, c, connect, message, code } = setup()
  expect(c.take(code, bridge)).toBe(false)
  a.receive(bridge, message, connect)
  a.receive(bridge, message, connect)
  expect(connect).toHaveBeenCalledOnce()
  expect(c.take(code, first)).toBe(true)
  expect(c.take(code, first)).toBe(false)
})
test('an expired or restarted session rejects old offers and invalid destinations', () => {
  vi.useFakeTimers()
  const { a, c, connect, message, code } = setup()
  const restarted = new PeerSetup(first, 'https://a.test.ts.net', (id) => id === bridge)
  restarted.receive(bridge, message, connect)
  expect(connect).not.toHaveBeenCalled()
  expect(() => a.receive(last, message, connect)).toThrow()
  expect(() =>
    a.receive(
      bridge,
      { ...message, introductions: [{ ...message.introductions[0], address: 'http://localhost' }] },
      connect,
    ),
  ).toThrow()
  vi.advanceTimersByTime(300000)
  expect(() => a.receive(bridge, message, connect)).toThrow()
  expect(c.take(code, first)).toBe(false)
  expect(connect).not.toHaveBeenCalled()
})
