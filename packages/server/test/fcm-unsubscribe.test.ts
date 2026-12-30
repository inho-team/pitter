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

test('FCM does not retry a late 503 after unsubscribe during the first send', async () => {
  vi.useFakeTimers({ now: 0 })
  try {
    const attempts: number[] = []
    let respond!: (response: Response) => void
    const first = new Promise<Response>((resolve) => {
      respond = resolve
    })
    const store = {
      getSetting: () => ({ publicKey: 'mock' }),
      pushSubscriptions: {
        list: () => [{ deviceId: 'demo', platform: 'android', token: 'old', lang: 'en', createdAt: 0 }],
        delete: vi.fn(),
      },
    } as unknown as PushOptions['store']
    const push = new PushService({
      store,
      keyDir: 'mock',
      now: Date.now,
      log: vi.fn(),
      fetch: async (url) => {
        if (String(url) === 'https://oauth2.googleapis.com/token')
          return Response.json({ access_token: 'mock', expires_in: 3600 })
        if (String(url) !== 'https://fcm.googleapis.com/v1/projects/demo/messages:send')
          throw new Error('unexpected URL')
        attempts.push(Date.now())
        return attempts.length === 1 ? first : new Response(null, { status: 200 })
      },
    })
    const sending = push.send({ kind: 'prChecks', tag: 'ci' })
    await vi.advanceTimersByTimeAsync(10)
    expect(attempts).toEqual([0])
    push.unsubscribe('demo')
    expect(push.status('demo').subscribed).toBe(false)
    await vi.advanceTimersByTimeAsync(10)
    respond(new Response(null, { status: 503 }))
    await vi.advanceTimersByTimeAsync(7000)
    await sending
    expect(attempts).toEqual([0])
  } finally {
    vi.useRealTimers()
  }
})
