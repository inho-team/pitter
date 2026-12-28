import type { Alert } from '@pitter/protocol'
import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { NativePush, postHttp2, type AppSub, type Post } from '../src/remote/native-push.js'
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
    return url.includes('oauth2') ? Response.json({ access_token: 'at', expires_in: 3600 }) : send()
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
  const send = (r: Response) =>
    new NativePush({ keyDir: keys(), now: () => 0, fetch: googleReply(() => r).fetch }).send(droid, alert, 1000)
  expect(await send(new Response('{"errorCode":"UNREGISTERED"}', { status: 404 }))).toEqual({ kind: 'gone' })
  expect(await send(new Response('', { status: 503 }))).toEqual({ kind: 'failed', why: 'FCM HTTP 503' })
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
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  expect(await postHttp2(`${at}/3/device/x`, { 'apns-topic': 't' }, 'hello', 5000)).toEqual({
    status: 400,
    body: 'POST t hello',
  })
  await expect(postHttp2(`${at}/slow`, {}, '', 50)).rejects.toThrow('timed out')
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
      agent: 'Codex',
      model: 'sk-private',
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
    expect(google.android.notification.channel_id).toBe(a.kind === 'phone' ? 'default' : a.kind)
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
