import { generateKeyPairSync } from 'node:crypto'
import { basename } from 'node:path'
import { expect, test, vi } from 'vitest'
import { NativePush, type AppSub } from '../src/remote/native-push.js'

vi.mock('node:fs', () => {
  const apple = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const google = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const files: Record<string, string> = {
    'AuthKey_ABCDE12345.p8': apple.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    'apple-team.txt': 'TEAM123456',
    'firebase.json': JSON.stringify({
      project_id: 'demo',
      client_email: 'a@demo.test',
      private_key: google.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    }),
  }
  return { readdirSync: () => Object.keys(files), readFileSync: (path: string) => files[basename(path)] }
})

const ios: AppSub = { platform: 'ios', token: 'ab'.repeat(32), lang: 'en', deviceId: 'one', createdAt: 1 }
const android: AppSub = { ...ios, platform: 'android', token: 'demo-token' }
const dismiss = { kind: 'dismiss', notificationId: 'notice-42' } as const

function setup() {
  const apple: { headers: Record<string, string>; payload: unknown }[] = []
  const google: unknown[] = []
  const push = new NativePush({
    keyDir: 'mock',
    now: () => 1000,
    apns: async (_, headers, body) => {
      apple.push({ headers, payload: JSON.parse(body) })
      return { status: 200, body: '' }
    },
    fetch: async (url, init) => {
      if (String(url) === 'https://oauth2.googleapis.com/token')
        return Response.json({ access_token: 'mock', expires_in: 3600 })
      google.push(JSON.parse(String(init?.body)))
      return Response.json({})
    },
  })
  return { push, apple, google }
}

test('APNs dismiss keeps only the background flag and the Expo dismissal data', async () => {
  const { push, apple } = setup()
  const input = { ...dismiss, tag: 'private' }
  expect(await push.send(ios, input, 1000)).toEqual({ kind: 'ok' })
  expect(apple).toHaveLength(1)
  expect(apple[0]!.headers).toMatchObject({ 'apns-push-type': 'background', 'apns-priority': '5' })
  expect(apple[0]!.headers).not.toHaveProperty('apns-collapse-id')
  expect(apple[0]!.payload).toEqual({ aps: { 'content-available': 1 }, body: dismiss })
})

test('FCM dismiss has data and delivery options only', async () => {
  const { push, google } = setup()
  const input = { ...dismiss, name: 'private' }
  expect(await push.send(android, input, 1000)).toEqual({ kind: 'ok' })
  expect(google).toEqual([
    { message: { token: android.token, data: dismiss, android: { priority: 'NORMAL', ttl: '300s' } } },
  ])
})

test('neither transport sends a blank or oversized dismissal ID', async () => {
  const { push, apple, google } = setup()
  for (const sub of [ios, android]) {
    for (const notificationId of [' ', '가'.repeat(1500)]) {
      expect((await push.send(sub, { kind: 'dismiss', notificationId }, 1000)).kind).toBe('failed')
    }
  }
  expect(apple).toEqual([])
  expect(google).toEqual([])
})

test('ordinary urgent alerts keep visible content, sound, grouping and priority', async () => {
  const { push, apple, google } = setup()
  const alert = { kind: 'needsYou', tag: 'session', bot: 'Seoha' } as const
  for (const sub of [ios, android]) expect(await push.send(sub, alert, 1000)).toEqual({ kind: 'ok' })
  const { headers, payload } = apple[0]!
  expect(headers).toMatchObject({ 'apns-push-type': 'alert', 'apns-priority': '10' })
  expect(headers['apns-collapse-id']).toBeTruthy()
  expect(payload).toMatchObject({ aps: { alert: expect.any(Object), sound: 'default' }, body: { kind: alert.kind } })
  expect(google[0]).toMatchObject({
    message: {
      notification: expect.any(Object),
      data: { kind: alert.kind },
      android: { priority: 'HIGH', notification: { tag: headers['apns-collapse-id'] } },
    },
  })
})
