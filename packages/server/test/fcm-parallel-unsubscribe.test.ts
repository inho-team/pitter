import { expect, test, vi } from 'vitest'
import { PushService, type PushOptions } from '../src/remote/push.js'

vi.mock('node:fs', () => ({
  readFileSync: () => JSON.stringify({ project_id: 'demo', client_email: 'demo@example.invalid', private_key: 'mock' }),
  readdirSync: () => [],
}))
vi.mock('node:crypto', async (original) => ({
  ...(await original<typeof import('node:crypto')>()),
  createPrivateKey: () => ({}),
  sign: () => Buffer.from('mock'),
}))

test('parallel FCM sends retry only the still subscribed device after both return 503', async () => {
  vi.useFakeTimers({ now: 0 })
  try {
    const attempts = new Map<string, number[]>()
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const remove = vi.fn()
    const store = {
      getSetting: () => ({ publicKey: 'mock' }),
      pushSubscriptions: {
        list: () =>
          ['a', 'b'].map((deviceId) => ({
            deviceId,
            platform: 'android',
            token: 'token-' + deviceId,
            lang: 'en',
            createdAt: 0,
          })),
        delete: remove,
      },
    } as unknown as PushOptions['store']
    const push = new PushService({
      store,
      keyDir: 'mock',
      now: Date.now,
      log: vi.fn(),
      fetch: async (url, init) => {
        if (String(url) === 'https://oauth2.googleapis.com/token')
          return Response.json({ access_token: 'mock', expires_in: 3600 })
        if (String(url) !== 'https://fcm.googleapis.com/v1/projects/demo/messages:send')
          throw new Error('unexpected URL')
        const token: string = JSON.parse(String(init?.body)).message.token
        const times = attempts.get(token) ?? []
        attempts.set(token, times)
        times.push(Date.now())
        if (times.length > 1) return new Response(null, { status: 200 })
        await pending
        return new Response(null, { status: 503 })
      },
    })
    const sending = push.send({ kind: 'prChecks', tag: 'ci' })
    await vi.advanceTimersByTimeAsync(10)
    expect(Object.fromEntries(attempts)).toEqual({ 'token-a': [0], 'token-b': [0] })
    push.unsubscribe('a')
    expect(push.status('a').subscribed).toBe(false)
    expect(push.status('b').subscribed).toBe(true)
    await vi.advanceTimersByTimeAsync(10)
    release()
    await vi.advanceTimersByTimeAsync(7000)
    await sending
    expect(remove.mock.calls).toEqual([['a']])
    expect(push.status('b').subscribed).toBe(true)
    expect(Object.fromEntries(attempts)).toEqual({ 'token-a': [0], 'token-b': [0, 1020] })
  } finally {
    vi.useRealTimers()
  }
})
