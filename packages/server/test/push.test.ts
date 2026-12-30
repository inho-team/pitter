import { alertData } from '../src/remote/native-push.js'
import { createECDH } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Hono } from 'hono'
import { mountPushRoutes, PushService, pushPayload } from '../src/remote/push.js'
import { openStore } from '../src/storage/store.js'

function ua() {
  const e = createECDH('prime256v1')
  e.generateKeys()
  return { p256dh: e.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') }
}

function setup(reply: (url: string) => number | Promise<number> = () => 201) {
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-push-')))
  const calls: { url: string; headers: Record<string, string>; body: Buffer }[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: Buffer.from(init.body as Uint8Array) })
    return new Response(null, { status: await reply(url) })
  }) as unknown as typeof globalThis.fetch
  const logs: string[] = []
  const push = new PushService({ store, keyDir: '/nonexistent', fetch, log: (l) => logs.push(l), now: () => 1_000_000 })
  return { store, push, calls, logs }
}

const sub = (n: string, lang: 'en' | 'ko' = 'en') => ({ endpoint: `https://push.test/${n}`, keys: ua(), lang })

test('VAPID keys are made once and stay the same after a restart', () => {
  const t = setup()
  const key = t.push.publicKey()
  expect(Buffer.from(key, 'base64url').length).toBe(65)
  const again = new PushService({ store: t.store, keyDir: '/nonexistent', fetch, log: () => {} })
  expect(again.publicKey()).toBe(key)
})

test('one subscription per device: subscribing again replaces it and revoking deletes it', async () => {
  const t = setup()
  expect(t.push.status('d1')).toMatchObject({ subscribed: false })
  t.push.subscribe('d1', sub('a'))
  t.push.subscribe('d1', sub('b'))
  t.push.subscribe('d2', sub('c'))
  expect(t.push.status('d1').subscribed).toBe(true)
  await t.push.send({ kind: 'test', tag: 'x' })
  expect(t.calls.map((c) => c.url).sort()).toEqual(['https://push.test/b', 'https://push.test/c'])
  t.push.unsubscribe('d1')
  t.push.dropDevice('d2')
  expect(t.push.has()).toBe(false)
})

test('adds the VAPID and encryption headers when sending, and writes in the language of the device', async () => {
  const t = setup()
  t.push.subscribe('d1', sub('a', 'ko'))
  await t.push.send({ kind: 'needsYou', name: 'Seoha', tag: 's1' })
  const c = t.calls[0]!
  expect(c.headers).toMatchObject({ 'content-encoding': 'aes128gcm', ttl: '3600', urgency: 'high' })
  expect(c.headers.authorization).toMatch(/^vapid t=.+, k=/)
  expect(c.body.readUInt32BE(16)).toBe(4096)
})

test('a push carries the space id', () => {
  const alert = { kind: 'needsYou', name: 'Seoha', detail: 'example.com', ask: 'login', tag: 't' } as const
  expect(JSON.parse(pushPayload({ ...alert, space: 'sp_a' }, 'ko'))).toEqual({
    title: '에이전트가 기다려요',
    body: 'Pitter를 열어 답해 주세요.',
    tag: expect.stringMatching(/^[\w-]{43}$/),
    kind: 'needsYou',
    space: 'sp_a',
  })
  expect(JSON.parse(pushPayload(alert, 'en'))).not.toHaveProperty('space')
  const chat = { hostId: 'h', sessionId: 's' }
  expect(JSON.parse(pushPayload({ ...alert, chat }, 'en')).chat).toEqual(chat)
})

test('410 and 404 delete the subscription, and other devices still receive when one device is stuck', async () => {
  const t = setup((url) => (url.endsWith('/gone') ? 410 : url.endsWith('/slow') ? new Promise(() => {}) : 201))
  t.push.subscribe('d1', sub('gone'))
  t.push.subscribe('d2', sub('slow'))
  t.push.subscribe('d3', sub('ok'))
  const sent = t.push.send({ kind: 'test', tag: 'x' }, { timeoutMs: 50 })
  await sent
  expect(t.push.status('d1').subscribed).toBe(false)
  expect(t.push.status('d2').subscribed).toBe(true)
  expect(t.calls.map((c) => c.url)).toContain('https://push.test/ok')
  // The full subscription address is not left in the logs.
  expect(t.logs.join('\n')).not.toContain('/gone')
})

test('only sends to a single device', async () => {
  const t = setup()
  t.push.subscribe('d1', sub('a'))
  t.push.subscribe('d2', sub('b'))
  await t.push.send({ kind: 'test', tag: 'x' }, { only: 'd2' })
  expect(t.calls.map((c) => c.url)).toEqual(['https://push.test/b'])
})

test('review 2: a long body is cut and sent', async () => {
  const t = setup()
  t.push.subscribe('d1', sub('a', 'ko'))
  await t.push.send({ kind: 'phone', detail: '가'.repeat(5000), tag: 'x' })
  expect(t.calls).toHaveLength(1)
  expect(t.logs).toEqual([])
})

test('only the device viewing this session skips delivery until it leaves', async () => {
  const t = setup()
  t.push.subscribe('phone', sub('one'))
  t.push.subscribe('tablet', sub('two'))
  const alert = { kind: 'workDone', tag: 's', session: { hostId: 'h', sessionId: 's' } } as const
  await t.push.send(alert, { accept: (id) => id !== 'phone' })
  expect(t.calls.map((c) => c.url)).toEqual(['https://push.test/two'])
  await t.push.send(alert)
  expect(t.calls.map((c) => c.url)).toEqual(['https://push.test/two', 'https://push.test/one', 'https://push.test/two'])
})

test('reminders identify the assistant without putting conversation identifiers in push data', () => {
  for (const assistant of ['digest', 'upcoming', 'staleAsk', 'stalledWork', 'idleTicket'] as const) {
    const alert = {
      kind: 'phone' as const,
      assistant,
      detail: '09:30',
      tag: 'notice',
      session: { hostId: 'private', sessionId: 'private' },
    }
    expect(alertData(alert)).toEqual({ kind: 'phone', assistant })
    expect(pushPayload(alert, 'ko')).not.toContain('private')
    expect(JSON.parse(pushPayload(alert, 'ko'))).toMatchObject({ kind: 'phone', assistant })
  }
})

test('push copies only opaque routing coordinates, with legacy chat support', () => {
  const alert = { kind: 'workDone', tag: 's' } as const
  const session = { hostId: 'h', sessionId: 's' },
    terminal = { hostId: 'h', terminalId: 't' }
  const summary = { ...session, title: 'private' }
  const payload = JSON.parse(pushPayload({ ...alert, session: summary }, 'en'))
  expect(payload).toMatchObject({ session, chat: session })
  expect(JSON.stringify(payload)).not.toContain('private')
  expect(JSON.parse(pushPayload({ ...alert, run: 'r' }, 'en')).run).toBe('r')
  const approval = JSON.parse(pushPayload({ ...alert, kind: 'approval', approvalId: 'a', session }, 'en'))
  expect(approval.approvalId).toBe('a')
  expect(approval).not.toHaveProperty('session')
  const bell = { ...alert, kind: 'bell' as const, terminal }
  expect(JSON.parse(pushPayload(bell, 'en')).terminal).toEqual(terminal)
  expect(alertData(bell)).toEqual({ kind: 'bell', terminalHostId: 'h', terminalId: 't' })
})

test.each([404, 410, 503, 'offline'])('reports a failed web test push (%s) only to its sender', async (status) => {
  const t = setup(() => {
    if (status === 'offline') throw new Error('private transport detail')
    return Number(status)
  })
  const app = new Hono()
  mountPushRoutes(app, t.push, () => 'phone')
  t.push.subscribe('phone', sub('one'))
  t.push.subscribe('other', sub('two'))
  const response = await app.request('/api/v1/push/test', { method: 'POST' })
  expect(response.status).toBe(502)
  const gone = status === 404 || status === 410
  expect(await response.json()).toEqual({
    code: 'push_failed',
    message: gone
      ? "The phone's notification address no longer works. Turn notifications on again."
      : 'Could not send the test notification. Try again later.',
  })
  expect(t.calls.map((c) => c.url)).toEqual(['https://push.test/one'])
  expect(t.push.status('phone').subscribed).toBe(!gone)
  expect(t.push.status('other').subscribed).toBe(true)
})
