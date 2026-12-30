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

for (const sub of [ios, android]) {
  for (const kind of ['needsYou', 'workDone', 'approval', 'test'] as const) {
    test(`${sub.platform} visible ${kind} carries only the intended notification ID`, async () => {
      const { push, apple, google } = setup()
      const notificationId =
        kind === 'needsYou' ? 'e01aa506-489a-4b59-95b2-31b073af4401' : '56a927a9-3eab-4955-a766-93de08737f72'
      const session = { hostId: 'host', sessionId: 'session' }
      const alert = {
        kind,
        tag: 'shared-tag',
        notificationId,
        ...(kind === 'approval' ? { approvalId: 'opaque' } : { session }),
      }
      expect(await push.send(sub, alert, 1000)).toEqual({ kind: 'ok' })
      const data =
        kind === 'approval'
          ? { kind, approvalId: 'opaque' }
          : { kind, ...session, ...(kind === 'test' ? {} : { notificationId }) }
      if (sub.platform === 'ios') {
        expect(apple).toMatchObject([
          { headers: { 'apns-push-type': 'alert' }, payload: { aps: { alert: expect.any(Object) }, body: data } },
        ])
      } else {
        expect(google).toMatchObject([{ message: { notification: expect.any(Object), data } }])
      }
      if (kind === 'approval' || kind === 'test') {
        const wire = JSON.stringify([apple, google])
        expect(wire).not.toContain('notificationId')
        expect(wire).not.toContain(notificationId)
      }
    })
  }
}
