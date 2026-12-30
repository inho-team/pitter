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

test.each(['before response', 'during backoff'])('FCM isolates same-token renewal %s', async (phase) => {
  vi.useFakeTimers({ now: 0 })
  try {
    const input = { platform: 'android', token: 'same-token-for-renewal', lang: 'en' } as const
    const attempts: [number, string, string][] = []
    let respond!: (response: Response) => void
    const first = new Promise<Response>((resolve) => {
      respond = resolve
    })
    const store = {
      getSetting: () => ({ publicKey: 'mock' }),
      pushSubscriptions: { list: () => [], save: vi.fn(), delete: vi.fn() },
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
        const { message } = JSON.parse(String(init?.body))
        attempts.push([Date.now(), message.data.kind, message.token])
        return attempts.length === 1 ? first : new Response(null, { status: 200 })
      },
    })
    push.subscribe('demo', input)
    const old = push.send({ kind: 'prChecks', tag: 'ci' })
    await vi.advanceTimersByTimeAsync(10)
    expect(attempts).toEqual([[0, 'prChecks', input.token]])
    const renew = () => {
      push.unsubscribe('demo')
      expect(push.status('demo').subscribed).toBe(false)
      push.subscribe('demo', input)
    }
    if (phase === 'before response') renew()
    await vi.advanceTimersByTimeAsync(10)
    respond(new Response(null, { status: 503 }))
    await vi.advanceTimersByTimeAsync(500)
    if (phase === 'during backoff') renew()
    await vi.advanceTimersByTimeAsync(6500)
    await old
    expect(await push.testApp('demo')).toEqual({ kind: 'ok' })
    expect(push.status('demo').subscribed).toBe(true)
    expect(attempts).toEqual([
      [0, 'prChecks', input.token],
      [7020, 'test', input.token],
    ])
  } finally {
    vi.useRealTimers()
  }
})
