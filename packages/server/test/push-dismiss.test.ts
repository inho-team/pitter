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
  const tags: [string, string | undefined][] = []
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
      if (message.data.kind === 'dismiss') tags.push([message.data.notificationId, message.data.shownTag])
      else tags.push([message.data.notificationId, message.android.notification.tag])
      return new Response(null, { status: status(message.token, message.data) })
    },
  })
  return { push, calls, tags, web }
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
  try {
    const work = ses('s1', 'working')
    a.onAgents('h1', [work])
    a.onAgents('h1', [ses('s1', 'attention')])
    a.onAgents('h1', [work])
    a.onAgents('h1', [ses('s1', 'idle')])
    a.seen(work.hostId, work.sessionId)
    a.seen(work.hostId, work.sessionId)
    await Promise.resolve()
    const ids = calls.filter(([, kind]) => kind !== 'dismiss').map(([, , id]) => id)
    expect(ids).toEqual([expect.any(String), expect.any(String)])
    expect(ids[0]).not.toBe(ids[1])
    expect(calls.filter(([, kind]) => kind === 'dismiss')).toEqual(ids.map((id) => [ios.token, 'dismiss', id]))
  } finally {
    a.activity.close()
  }
})

test('dismiss reaches phones that got the original, also after they register again, and never web', async () => {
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
  expect(calls.filter(([, kind]) => kind === 'dismiss')).toEqual(
    expect.arrayContaining([
      [android.token, 'dismiss', 'original'],
      [ios.token, 'dismiss', 'original'],
    ]),
  )
  expect(calls.filter(([, kind]) => kind === 'dismiss')).toHaveLength(2)
  await push.send({ ...alert, notificationId: 'second' }, { only: 'later' })
  await push.dismiss('second')
  expect(calls.slice(-1)).toEqual([[ios.token, 'dismiss', 'second']])
  expect(calls.filter(([, kind]) => kind === 'dismiss')).toHaveLength(3)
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
      push.unsubscribe('b')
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

test('an APNs retry continues after the phone registers the same address again', async () => {
  vi.useFakeTimers({ now: 0 })
  try {
    const { push, calls } = setup('needsYou')
    push.subscribe('phone', ios)
    const pending = push.send(alert)
    await vi.advanceTimersByTimeAsync(100)
    push.subscribe('phone', ios)
    await vi.advanceTimersByTimeAsync(10000)
    await pending
    expect(calls.map(([, kind]) => kind)).toEqual(Array(4).fill('needsYou'))
  } finally {
    vi.useRealTimers()
  }
})

test('a dismissal follows the phone to its new address', async () => {
  const { push, calls } = setup()
  push.subscribe('phone', android)
  await push.send(alert)
  push.subscribe('phone', { ...android, token: 'rotated' })
  await push.dismiss(alert.notificationId)
  expect(calls).toEqual([
    [android.token, 'needsYou', 'original'],
    ['rotated', 'dismiss', 'original'],
  ])
})

test('a dismissal names the Android tag only while its notification holds it', async () => {
  const { push, tags } = setup()
  push.subscribe('phone', android)
  await push.send(alert)
  await push.dismiss('original')
  const tag = tags[0]![1]
  expect(tag).toEqual(expect.any(String))
  expect(tags).toEqual([
    ['original', tag],
    ['original', tag],
  ])
  tags.length = 0
  await push.send({ ...alert, notificationId: 'old' })
  // The alerter claims the old ID just before it sends the replacement.
  const dismissal = push.dismiss('old')
  await Promise.all([push.send({ ...alert, notificationId: 'new' }), dismissal])
  expect(tags).toEqual(
    expect.arrayContaining([
      ['old', undefined],
      ['new', tag],
    ]),
  )
  expect(tags).toHaveLength(3)
})

test('a dismissal that waits to be sent again drops the tag once a newer notification takes it', async () => {
  vi.useFakeTimers({ now: 0 })
  try {
    const { push, tags } = setup('dismiss')
    push.subscribe('phone', android)
    await push.send(alert)
    const dismissal = push.dismiss('original')
    await vi.advanceTimersByTimeAsync(100)
    await push.send({ ...alert, notificationId: 'new' })
    await vi.advanceTimersByTimeAsync(10000)
    await dismissal
    const tag = tags[0]![1]
    expect(tags).toEqual([
      ['original', tag],
      ['original', tag],
      ['new', tag],
      ['original', undefined],
      ['original', undefined],
      ['original', undefined],
    ])
  } finally {
    vi.useRealTimers()
  }
})
