import { expect, test, vi } from 'vitest'
import { NativePush, type AppSub } from '../src/remote/native-push.js'

vi.mock('node:fs', () => ({
  readdirSync: () => ['AuthKey_AAAAAAAAAA.p8'],
  readFileSync: (path: string) =>
    path.endsWith('apple-team.txt')
      ? 'AAAAAAAAAA'
      : JSON.stringify({ project_id: 'demo', client_email: 'demo@example.invalid', private_key: 'mock' }),
}))
vi.mock('node:crypto', async (original) => ({
  ...(await original<typeof import('node:crypto')>()),
  createPrivateKey: () => ({}),
  sign: () => Buffer.from('mock'),
}))

const phone = { lang: 'en', deviceId: 'd1', createdAt: 1 } as const
const alert = { kind: 'needsYou', tag: 'session' } as const

test.each([
  ['production', ['api.push.apple.com']],
  ['sandbox', ['api.sandbox.push.apple.com']],
  [undefined, ['api.push.apple.com', 'api.sandbox.push.apple.com']],
] as const)('an iPhone that registered as %s is tried at %j', async (environment, expected) => {
  const hosts: string[] = []
  const push = new NativePush({
    keyDir: 'mock',
    now: () => 0,
    apns: async (url) => {
      hosts.push(new URL(url).host)
      return { status: 400, body: '{"reason":"BadDeviceToken"}' }
    },
  })
  const ios: AppSub = { ...phone, platform: 'ios', token: 'ab'.repeat(32), ...(environment ? { environment } : {}) }
  expect(await push.send(ios, alert, 1000)).toEqual({ kind: 'gone' })
  expect(hosts).toEqual(expected)
})

test.each([
  ['The registration token is not a valid FCM registration token', { kind: 'gone' }],
  ['Invalid value at message.android.ttl', { kind: 'failed', why: 'FCM HTTP 400' }],
])('a refused Android message deletes the registration only for a bad address: %s', async (message, result) => {
  const fetch = vi.fn(async (url: unknown) =>
    String(url) === 'https://oauth2.googleapis.com/token'
      ? Response.json({ access_token: 'mock', expires_in: 3600 })
      : Response.json({ error: { status: 'INVALID_ARGUMENT', message } }, { status: 400 }),
  )
  const push = new NativePush({ keyDir: 'mock', now: () => 0, fetch })
  expect(await push.send({ ...phone, platform: 'android', token: 'android-token' }, alert, 1000)).toEqual(result)
  expect(fetch).toHaveBeenCalledTimes(2)
})
