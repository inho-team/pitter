import { DEFAULT_SETTINGS } from '@pitter/protocol'
import { Alerter } from '../src/remote/alerts.js'
import { ses } from './alert-fixture.js'
import { expect, test, vi } from 'vitest'
import { PushService, type PushOptions } from '../src/remote/push.js'

vi.mock('node:fs', () => ({
  readdirSync: () => ['AuthKey_AAAAAAAAAA.p8'],
  readFileSync: (path: string) => {
    if (path.endsWith('apple-team.txt')) return 'AAAAAAAAAA'
    if (path.endsWith('.p8')) return 'mock'
    return JSON.stringify({ project_id: 'demo', client_email: 'demo@example.invalid', private_key: 'mock' })
  },
}))
vi.mock('node:crypto', async (original) => ({
  ...(await original<typeof import('node:crypto')>()),
  createPrivateKey: () => ({}),
  sign: () => Buffer.from('mock'),
}))

vi.mock('../src/remote/web-push.js', async (original) => ({
  ...(await original<typeof import('../src/remote/web-push.js')>()),
  encryptPayload: () => Buffer.from('mock'),
  vapidAuth: () => 'mock',
}))

const ios = { platform: 'ios', token: 'ab'.repeat(32), lang: 'en' } as const
const android = { platform: 'android', token: 'android-token', lang: 'en' } as const
const alert = { kind: 'needsYou', tag: 'session', notificationId: 'original' } as const

function setup(failKind?: string) {
  const calls: [string, string, string | undefined][] = []
  const web = vi.fn()
  const status = (token: string, data: { kind: string; notificationId?: string }) => {
    calls.push([token, data.kind, data.notificationId])
    return data.kind === failKind ? 503 : 200
  }
  const push = new PushService({
    store: {
      getSetting: () => undefined,
      pushSubscriptions: { list: () => [], save: vi.fn(), delete: vi.fn() },
    } as unknown as PushOptions['store'],
    keyDir: 'mock',
    log: vi.fn(),
    now: Date.now,
    apns: async (url, _, body) => ({
      status: status(url.split('/').at(-1)!, JSON.parse(body).body),
      body: '',
    }),
    fetch: async (url, init) => {
      if (String(url) === 'https://oauth2.googleapis.com/token')
        return Response.json({ access_token: 'mock', expires_in: 3600 })
      if (String(url) === 'https://web.invalid/') {
        web()
        return new Response(null)
      }
      const { message } = JSON.parse(String(init?.body))
      return new Response(null, { status: status(message.token, message.data) })
    },
  })
  return { push, calls, web }
}

test('Alerter replacement and seen dismiss each original ID once through PushService', async () => {
  const { push, calls } = setup()
  push.subscribe('phone', ios)
  const a = new Alerter({
    push,
    settings: () => DEFAULT_SETTINGS,
    lang: () => 'en',
    now: () => new Date(2026, 11, 19, 12).getTime(),
    sessionName: (s) => s.title,
  })
  const ids: string[] = []
  a.on('alert', (event) => ids.push(event.notificationId!))
  try {
    const work = ses('s1', 'working')
    a.onAgents('h1', [work])
    a.onAgents('h1', [ses('s1', 'attention')])
    a.onAgents('h1', [work])
    a.onAgents('h1', [ses('s1', 'idle')])
    a.seen(work.hostId, work.sessionId)
    a.seen(work.hostId, work.sessionId)
    await Promise.resolve()
    expect(ids).toEqual([expect.any(String), expect.any(String)])
    expect(ids[0]).not.toBe(ids[1])
    expect(calls.filter(([, kind]) => kind === 'dismiss')).toEqual(ids.map((id) => [ios.token, 'dismiss', id]))
  } finally {
    a.activity.close()
  }
})

test('dismiss uses only original accepted, unchanged app registrations and never web', async () => {
  const { push, calls, web } = setup()
  push.subscribe('web', { endpoint: 'https://web.invalid/', keys: { auth: 'a', p256dh: 'b' }, lang: 'en' })
  push.subscribe('keep', android)
  push.subscribe('excluded', ios)
  push.subscribe('renew', ios)
  push.subscribe('gone', ios)
  push.subscribe('replace', ios)
  await push.send(alert, { accept: (id) => id !== 'excluded' })
  push.subscribe('renew', ios)
  push.dropDevice('gone')
  push.subscribe('replace', { ...android, token: 'new' })
  push.subscribe('later', ios)
  await push.dismiss('unknown')
  await push.dismiss(alert.notificationId)
  await push.dismiss(alert.notificationId)
  expect(web).toHaveBeenCalledTimes(1)
  expect(calls.filter(([, kind]) => kind === 'dismiss')).toEqual([[android.token, 'dismiss', 'original']])
  await push.send({ ...alert, notificationId: 'second' }, { only: 'later' })
  await push.dismiss('second')
  expect(calls.slice(-1)).toEqual([[ios.token, 'dismiss', 'second']])
  expect(calls.filter(([, kind]) => kind === 'dismiss')).toHaveLength(2)
})

test.each(['needsYou', 'dismiss'])('stops delayed APNs and FCM retries for %s', async (kind) => {
  vi.useFakeTimers({ now: 0 })
  try {
    const { push, calls } = setup(kind)
    push.subscribe('a', android)
    push.subscribe('b', ios)
    const original = push.send(alert)
    await vi.advanceTimersByTimeAsync(100)
    expect(calls).toHaveLength(2)
    const dismissal = push.dismiss(alert.notificationId)
    await vi.advanceTimersByTimeAsync(100)
    expect(calls).toHaveLength(4)
    if (kind === 'dismiss') {
      push.unsubscribe('a')
      push.subscribe('b', ios)
    }
    await vi.advanceTimersByTimeAsync(10000)
    await Promise.all([original, dismissal])
    expect(calls).toHaveLength(4)
    expect(calls.filter(([, k]) => k === 'dismiss')).toEqual(
      expect.arrayContaining([
        [ios.token, 'dismiss', 'original'],
        [android.token, 'dismiss', 'original'],
      ]),
    )
  } finally {
    vi.useRealTimers()
  }
})

test('an APNs retry cannot follow a same-token replacement', async () => {
  vi.useFakeTimers({ now: 0 })
  try {
    const { push, calls } = setup('needsYou')
    push.subscribe('phone', ios)
    const pending = push.send(alert)
    await vi.advanceTimersByTimeAsync(100)
    push.subscribe('phone', ios)
    await vi.advanceTimersByTimeAsync(10000)
    await pending
    expect(calls.map(([, kind]) => kind)).toEqual(['needsYou'])
  } finally {
    vi.useRealTimers()
  }
})
