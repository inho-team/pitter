import { notificationChannel, type Alert } from '@pitter/protocol'
import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { postHttp2, type Post } from '../src/remote/apns-http2.js'
import { alertData, NativePush, type AppSub } from '../src/remote/native-push.js'
import { PushService } from '../src/remote/push.js'
import { openStore } from '../src/storage/store.js'

const pem = (k: KeyObject) => k.export({ type: 'pkcs8', format: 'pem' }) as string
const apple = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const google = generateKeyPairSync('rsa', { modulusLength: 2048 })
const temp = () => mkdtempSync(join(tmpdir(), 'pitter-push-'))

function keys(): string {
  const dir = temp()
  writeFileSync(join(dir, 'AuthKey_ABCDE12345.p8'), pem(apple.privateKey))
  writeFileSync(join(dir, 'apple-team.txt'), 'TEAM123456\n')
  writeFileSync(
    join(dir, 'firebase.json'),
    JSON.stringify({ project_id: 'demo', client_email: 'a@demo.test', private_key: pem(google.privateKey) }),
  )
  return dir
}
const phone: AppSub = { platform: 'ios', token: 'ab'.repeat(32), lang: 'ko', deviceId: 'd1', createdAt: 1 }
const droid: AppSub = { ...phone, platform: 'android', token: 'token:abcdefghijklmnopqrstuvwxyz' }
const alert: Alert = {
  kind: 'needsYou',
  name: 'secret title',
  detail: 'rm -rf secret',
  bot: 'Seoha',
  session: { hostId: 'h', sessionId: 's' },
  tag: 'session-h-s',
}
const parts = (token: string) =>
  token
    .split('.')
    .slice(0, 2)
    .map((x) => JSON.parse(Buffer.from(x, 'base64url').toString()) as unknown)
const signed = (token: string, key: KeyObject) => {
  const [head, claims, sig] = token.split('.') as [string, string, string]
  return verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(sig, 'base64url'),
  )
}

test('Apple gets only a signed token, the kind and the bot name', async () => {
  const sent: { url: string; headers: Record<string, string>; body: string }[] = []
  let now = 1_000_000
  const push = new NativePush({
    keyDir: keys(),
    now: () => now,
    apns: async (url, headers, body) => (sent.push({ url, headers, body }), { status: 200, body: '' }),
  })
  expect(await push.send(phone, alert, 1000)).toEqual({ kind: 'ok' })
  const [{ url, headers, body }] = sent as [(typeof sent)[number]]
  expect(url).toBe(`https://api.push.apple.com/3/device/${phone.token}`)
  expect(headers).toMatchObject({ 'apns-topic': 'dev.pitter.mobile', 'apns-priority': '10' })
  expect(Buffer.byteLength(headers['apns-collapse-id']!)).toBeLessThanOrEqual(64)
  const token = headers.authorization!.replace('bearer ', '')
  expect(parts(token)).toEqual([
    { alg: 'ES256', kid: 'ABCDE12345' },
    { iss: 'TEAM123456', iat: 1000 },
  ])
  expect(signed(token, apple.publicKey)).toBe(true)
  expect(body).toContain('Seoha 님이 기다려요')
  expect(body).not.toContain('secret')
  expect(JSON.parse(body)).toMatchObject({ body: { kind: 'needsYou', hostId: 'h', sessionId: 's' } })
  // The token is reused for 40 minutes.
  now += 39 * 60_000
  await push.send(phone, alert, 1000)
  expect(sent[1]!.headers.authorization).toBe(headers.authorization)
  now += 60_000
  await push.send(phone, alert, 1000)
  expect(sent[2]!.headers.authorization).not.toBe(headers.authorization)
})

test('the token of a development app is sent again to the test server, and the registration is deleted when neither knows it', async () => {
  const hosts: string[] = []
  const bad = { status: 400, body: '{"reason":"BadDeviceToken"}' }
  const make = (sandbox: { status: number; body: string }) =>
    new NativePush({
      keyDir: keys(),
      now: () => 0,
      apns: async (url) => {
        hosts.push(new URL(url).host)
        return url.includes('sandbox') ? sandbox : bad
      },
    })
  expect(await make({ status: 200, body: '' }).send(phone, alert, 1000)).toEqual({ kind: 'ok' })
  expect(hosts).toEqual(['api.push.apple.com', 'api.sandbox.push.apple.com'])
  expect(await make(bad).send(phone, alert, 1000)).toEqual({ kind: 'gone' })
  expect(await make({ status: 403, body: '{"reason":"InvalidProviderToken"}' }).send(phone, alert, 1000)).toEqual({
    kind: 'failed',
    why: 'APNs HTTP 403 InvalidProviderToken',
  })
})

function googleReply(send: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return url === 'https://oauth2.googleapis.com/token'
      ? Response.json({ access_token: 'at', expires_in: 3600 })
      : send()
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

test('Google gets an access token fetched for it, which is reused for an hour', async () => {
  const g = googleReply(() => Response.json({}))
  const push = new NativePush({ keyDir: keys(), now: () => 0, fetch: g.fetch })
  expect(await push.send(droid, alert, 1000)).toEqual({ kind: 'ok' })
  await push.send(droid, alert, 1000)
  expect(g.calls.map((c) => c.url)).toEqual([
    'https://oauth2.googleapis.com/token',
    'https://fcm.googleapis.com/v1/projects/demo/messages:send',
    'https://fcm.googleapis.com/v1/projects/demo/messages:send',
  ])
  const assertion = new URLSearchParams(g.calls[0]!.init.body as string).get('assertion')!
  expect(signed(assertion, google.publicKey)).toBe(true)
  const body = g.calls[1]!.init.body as string
  expect(body).not.toContain('secret')
  expect(JSON.parse(body)).toMatchObject({
    message: { token: droid.token, data: { hostId: 'h' }, android: { priority: 'HIGH' } },
  })
})

test('an Android phone that deleted the app is gone, and other errors leave a reason', async () => {
  const gone = googleReply(() => Response.json({ errorCode: 'UNREGISTERED' }, { status: 404 }))
  const push = new NativePush({ keyDir: keys(), now: () => 0, fetch: gone.fetch })
  expect(await push.send(droid, alert, 1000)).toEqual({ kind: 'gone' })

  vi.useFakeTimers({ now: 0 })
  try {
    const attempts: number[] = []
    const busy = googleReply(() => {
      attempts.push(Date.now())
      return new Response('', { status: 503 })
    })
    const retrying = new NativePush({ keyDir: keys(), now: Date.now, fetch: busy.fetch })
    const result = retrying.send(droid, alert, 1000)
    await vi.advanceTimersByTimeAsync(7000)
    expect(await result).toEqual({ kind: 'failed', why: 'FCM HTTP 503' })
    expect(attempts).toEqual([0, 1000, 3000, 7000])
  } finally {
    vi.useRealTimers()
  }
})

test('says it cannot send when the key is missing or broken, without telling the content of the key', async () => {
  const dir = temp()
  const push = new NativePush({ keyDir: dir, now: () => 0 })
  expect([push.ready('ios'), push.ready('android')]).toEqual([false, false])
  expect(await push.send(phone, alert, 1000)).toEqual({ kind: 'failed', why: 'there is no APNs key' })
  writeFileSync(join(dir, 'AuthKey_ABCDE12345.p8'), 'secret content')
  expect(await push.send(phone, alert, 1000)).toMatchObject({ why: 'apple-team.txt has no 10-character team ID' })
  writeFileSync(join(dir, 'apple-team.txt'), 'TEAM123456')
  expect(await push.send(phone, alert, 1000)).toEqual({
    kind: 'failed',
    why: 'could not read the AuthKey_ABCDE12345.p8 key',
  })
  writeFileSync(join(dir, 'firebase.json'), '{"secret":1}')
  expect(await push.send(droid, alert, 1000)).toEqual({
    kind: 'failed',
    why: 'firebase.json is not a service account key',
  })
})

const servers: { close(): void }[] = []
afterEach(() => servers.splice(0).forEach((s) => s.close()))

test('sends over HTTP/2 and reads the answer; no answer is a timeout', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/slow') return
    let body = ''
    req.on('data', (d: Buffer) => (body += d.toString()))
    req.on('end', () => {
      res.writeHead(400)
      res.end(`${req.method} ${req.headers['apns-topic'] as string} ${body}`)
    })
  })
  let sessions = 0
  server.on('session', () => sessions++)
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  expect(await postHttp2(`${at}/3/device/x`, { 'apns-topic': 't' }, 'hello', 5000)).toEqual({
    status: 400,
    body: 'POST t hello',
  })
  const slow = expect(postHttp2(`${at}/slow`, {}, '', 50)).rejects.toThrow('timed out')
  const other = postHttp2(`${at}/3/device/y`, {}, '', 5000)
  await slow
  expect((await other).status).toBe(400)
  expect((await postHttp2(`${at}/3/device/z`, {}, '', 5000)).status).toBe(400)
  expect(sessions).toBe(1)
})

test('app and web registrations do not mix, and an expired app registration is deleted', async () => {
  const store = openStore(temp())
  let status = 200
  const apns: Post = async () => ({ status, body: '' })
  const make = () => new PushService({ store, keyDir: keys(), apns, log: () => {}, now: () => 0 })
  const push = make()
  push.subscribe('d1', { platform: 'ios', token: phone.token, lang: 'ko' })
  expect(push.appStatus('d1')).toEqual({ subscribed: true, ready: { ios: true, android: true } })
  // It stays after a restart.
  expect(make().appStatus('d1').subscribed).toBe(true)
  expect(await push.testApp('d1')).toEqual({ kind: 'ok' })
  expect(await push.testApp('missing device')).toBeUndefined()
  status = 410
  await push.send(alert)
  expect(push.appStatus('d1').subscribed).toBe(false)
})

test('both transports and web share redaction, routing, grouping, byte limits and opaque approvals', async () => {
  const { pushPayload } = await import('../src/remote/push.js')
  const sent: { headers: Record<string, string>; body: string }[] = []
  const g = googleReply(() => Response.json({}))
  const push = new NativePush({
    keyDir: keys(),
    now: () => 0,
    fetch: g.fetch,
    apns: async (_, headers, body) => {
      sent.push({ headers, body })
      return { status: 200, body: '' }
    },
  })
  const sample: Alert = {
    ...alert,
    worktreeId: 'private-root',
    askId: 'q',
    revision: 4,
    context: {
      project: 'Demo',
      branch: 'feat/push',
      agent: 'Codex sk-private',
      summary: 'Ship? Bearer private\nLater /Users/private/a\n+ secret',
    },
  }
  async function send(a: Alert) {
    for (const sub of [phone, droid]) expect(await push.send(sub, a, 1000)).toEqual({ kind: 'ok' })
    const ios = sent.at(-1)!
    const android = g.calls.at(-1)!.init.body as string
    const web = pushPayload(a, 'ko')
    for (const body of [ios.body, android, web]) {
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(4096)
      expect(body).not.toMatch(/private|secret|sk-|Bearer|\/Users\//)
    }
    const apple = JSON.parse(ios.body)
    const google = JSON.parse(android).message
    expect(google.notification).toEqual(apple.aps.alert)
    expect(JSON.parse(web)).toMatchObject(google.notification)
    expect(google.data).toEqual(apple.body)
    expect(google.android.notification.tag).toBe(ios.headers['apns-collapse-id'])
    expect(google.android.notification.channel_id).toBe(notificationChannel(a.kind))
    expect(apple.aps['thread-id']).toHaveLength(43)
    return { apple, tag: google.android.notification.tag }
  }
  for (const level of ['minimal', 'summary', 'detail'] as const) {
    for (const [assistant, detail] of [
      ['digest', '3'],
      ['upcoming', '14:00'],
      ['staleAsk', '17'],
    ] as const) {
      const notice = await send({ kind: 'phone', assistant, detail, level, tag: 'test' })
      expect(notice.apple.aps.alert.body.includes(detail)).toBe(level !== 'minimal')
      expect(notice.apple.body).toEqual({ kind: 'phone', assistant })
    }
    await send({ kind: 'phone', detail: 'secret', level, tag: 'test' })
    await send({ kind: 'phone', assistant: 'digest', detail: 'secret', level, tag: 'test' })
    const { apple } = await send({ ...sample, level })
    expect(apple.body).toEqual({ kind: 'needsYou', sessionId: 's', hostId: 'h', askId: 'q', revision: '4' })
    expect(apple.aps.alert.title.includes('Demo')).toBe(level !== 'minimal')
    expect(apple.aps.alert.body.includes('Ship?')).toBe(level !== 'minimal')
    expect(apple.aps.alert.body.includes('Later')).toBe(level === 'detail')
    const approval = await send({ ...sample, kind: 'approval', level, approvalId: 'opaque', quick: true })
    expect(approval.apple.aps.category).toBe('approvalOnce')
    expect(approval.apple.body).toEqual({ kind: 'approval', approvalId: 'opaque' })
    expect(JSON.stringify(approval)).not.toMatch(/Demo|Codex|Ship|Later/)
  }
  for (const level of ['minimal', 'summary', 'detail'] as const) {
    const checks = await send({
      kind: 'prChecks',
      tag: 'ci',
      level,
      checksTarget: 'a'.repeat(64),
      context: {
        project: 'Demo',
        branch: 'feat/push',
        pr: { number: 123, failing: ['CI / test', 'token=private', '/Users/private/x'], failed: 3, total: 5 },
      },
    })
    expect(checks.apple.body).toEqual({
      kind: 'prChecks',
      checksTarget: 'a'.repeat(64),
      ...(level === 'minimal' ? {} : { prNumber: '123' }),
    })
    expect(checks.apple.aps.alert).toEqual(
      level === 'minimal'
        ? { title: 'PR 검사가 실패했어요', body: 'Pitter에서 검사 결과를 확인하세요.' }
        : {
            title: '[Demo · feat/push #123] ❌ PR 검사 실패',
            body: 'CI / test, [redacted], [redacted] · 5개 중 3개 실패',
          },
    )
    const details = { step: 'sk-private', site: 'Bearer private', app: 'C:\\private', terminal: '/Users/private' }
    for (const kind of ['inbox', 'failed', 'pushPr', 'workDone', 'bell', 'needsYou'] as const)
      await send({ kind, tag: kind, level, ask: 'login', context: { title: 'TOKEN=private', ...details } })
    await send({
      kind: 'alert80',
      tag: 'usage',
      level,
      context: { usage: { host: '/Users/private', engine: 'Claude', window: 'weekly', percent: 81 } },
    })
  }
  const markdown = await send({
    ...sample,
    kind: 'workDone',
    context: {
      agent: 'codex',
      summary: 'Done. **Signed** - **[PR #42](https://private/pr/42)** merged. - **Next steps',
    },
  })
  expect(markdown.apple.aps.alert.body).toBe('codex · Done. Signed • PR #42 merged. • Next steps')
  const first = await send(sample)
  const latest = await send({ ...sample, session: { hostId: 'h', sessionId: 'latest' }, tag: 'new' })
  expect(latest.tag).toBe(first.tag)
  expect(latest.apple.body.sessionId).toBe('latest')
  const done = await send({
    ...alert,
    kind: 'workDone',
    worktreeId: 'private-root',
    turnId: 't',
    context: { summary: '👨‍👩‍👧‍👦'.repeat(300) },
  })
  expect(done.apple.body.turnId).toBe('t')
  expect(done.apple.aps['thread-id']).toBe(first.apple.aps['thread-id'])
  expect(done.tag).not.toBe(first.tag)
  await send({ kind: 'failed', run: 'r', tag: 'r' })
  const before = g.calls.length
  expect(await push.send(droid, { ...sample, askId: 'x'.repeat(4096) }, 1000)).toMatchObject({ kind: 'failed' })
  expect(g.calls).toHaveLength(before)
})

test('masks sensitive patterns before choosing lines and filtering code', async () => {
  const { maskPreview } = await import('../src/remote/push-content.js')
  for (const value of [
    'TOKEN=private',
    'API_KEY="private value"',
    'AUTHORIZATION: Bearer private',
    'ghp_private',
    'github_pat_private',
    'xoxb-private',
    'eyJprivate.a.b',
    'AKIAprivate',
    'a1'.repeat(16),
    'https://user:private@example.invalid/?token=abc#access_token=def',
    '?token=private',
    'user@example.invalid',
    '010-1234-5678',
    '/home/private/a',
    'C:\\Users\\private\\a',
  ]) {
    expect(maskPreview(value)).toBe('[redacted]')
  }
  expect(maskPreview('Call +82 10-1234-5678')).toBe('Call [redacted]')
  expect(maskPreview('First\n```js\nprivate\n```\n@@ hunk\n+private\n-private\nNext')).toBe('First\nNext')
})

test('APNs retries a timeout and 502 within the original expiration', async () => {
  vi.useFakeTimers({ now: 0 })
  try {
    const times: number[] = []
    const push = new NativePush({
      keyDir: keys(),
      now: Date.now,
      apns: async (_, headers) => {
        times.push(Date.now())
        expect(headers['apns-expiration']).toBe('300')
        if (times.length === 1) throw new Error('APNs timed out')
        return { status: times.length === 2 ? 502 : 200, body: '' }
      },
    })
    const sent = push.send(phone, alert, 1000)
    await vi.advanceTimersByTimeAsync(3000)
    expect(await sent).toEqual({ kind: 'ok' })
    expect(times).toEqual([0, 1000, 3000])
  } finally {
    vi.useRealTimers()
  }
})

test('FCM refreshes once on 401 and preserves the ID and remaining lifetime across retries', async () => {
  vi.useFakeTimers({ now: 0 })
  try {
    let tokens = 0
    const attempts: unknown[] = []
    const push = new NativePush({
      keyDir: keys(),
      now: Date.now,
      fetch: async (url, init) => {
        if (String(url) === 'https://oauth2.googleapis.com/token')
          return Response.json({ access_token: String(++tokens), expires_in: 3600 })
        const { message } = JSON.parse(String(init?.body))
        attempts.push([
          Date.now(),
          new Headers(init?.headers).get('authorization'),
          message.android.ttl,
          message.data.notificationId,
        ])
        if (attempts.length === 1) return new Response(null, { status: 401 })
        if (attempts.length === 2) throw new TypeError('fetch failed')
        if (attempts.length === 3) return new Response(null, { status: 429, headers: { 'Retry-After': '5' } })
        return Response.json({})
      },
    })
    const sent = push.send(droid, { ...alert, notificationId: 'same' }, 1000)
    await vi.advanceTimersByTimeAsync(6000)
    expect(await sent).toEqual({ kind: 'ok' })
    expect(attempts).toEqual([
      [0, 'Bearer 1', '300s', 'same'],
      [0, 'Bearer 2', '300s', 'same'],
      [1000, 'Bearer 2', '299s', 'same'],
      [6000, 'Bearer 2', '294s', 'same'],
    ])
  } finally {
    vi.useRealTimers()
  }
})

test('an answered approval stops retrying before its ten-minute deadline', async () => {
  vi.useFakeTimers({ now: 0 })
  try {
    let pending = true
    const apns = vi.fn(async () => ({ status: 503, body: '' }))
    const push = new NativePush({ keyDir: keys(), now: Date.now, approvalPending: () => pending, apns })
    const result = push.send(phone, { kind: 'approval', approvalId: 'a', tag: 'approval' }, 1000)
    await vi.advanceTimersByTimeAsync(10)
    pending = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(await result).toMatchObject({ kind: 'failed' })
    expect(apns).toHaveBeenCalledTimes(1)
    expect(apns).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ 'apns-expiration': '600' }),
      expect.anything(),
      1000,
    )
  } finally {
    vi.useRealTimers()
  }
})

test('a late OAuth response cannot send an expired notification', async () => {
  let now = 0
  const fetch = vi.fn(async () => {
    now += 300_000
    return Response.json({ access_token: 'token', expires_in: 3600 })
  })
  const push = new NativePush({ keyDir: keys(), now: () => now, fetch })
  expect(await push.send(droid, alert, 1000)).toMatchObject({ kind: 'failed' })
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('a late invalidation cannot remove a rotated token', async () => {
  const store = openStore(temp())
  try {
    const tokens: string[] = []
    const push = new PushService({
      store,
      keyDir: keys(),
      log: vi.fn(),
      fetch: async (url, init) => {
        if (String(url) === 'https://oauth2.googleapis.com/token')
          return Response.json({ access_token: 'mock', expires_in: 3600 })
        tokens.push(JSON.parse(String(init?.body)).message.token)
        if (tokens.length === 1) {
          push.subscribe('phone', { ...droid, token: 'rotated' })
          return Response.json({ errorCode: 'UNREGISTERED' }, { status: 404 })
        }
        return Response.json({})
      },
    })
    push.subscribe('phone', droid)
    await push.send(alert)
    await push.send(alert)
    expect(tokens).toEqual([droid.token, 'rotated'])
  } finally {
    store.close()
  }
})

test('an app control alert carries the request id apart from a question id', () => {
  const session = { hostId: 'h1', sessionId: 's1' }
  const data = alertData({
    kind: 'needsYou',
    tag: 'computer-c1',
    ask: 'use',
    session,
    chat: session,
    computerAskId: 'c1',
  })
  expect(data).toEqual({ kind: 'needsYou', ...session, computerAskId: 'c1' })
})
