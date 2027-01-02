import { beforeEach, expect, test, vi } from 'vitest'
import { appPush } from '../src/connection/push'
import { showPush } from '../src/state/push'

type Task = (body: { data: unknown }) => Promise<unknown>
const native = vi.hoisted(() => ({
  tasks: new Map<string, unknown>(),
  shown: [] as unknown[],
  removed: [] as string[],
}))
vi.mock('expo-task-manager', () => ({ defineTask: (name: string, run: unknown) => native.tasks.set(name, run) }))
vi.mock('expo-notifications', () => ({
  BackgroundNotificationTaskResult: { NewData: 0, NoData: 1 },
  registerTaskAsync: async (name: string) => {
    if (!native.tasks.has(name)) throw new Error('registered before it was defined')
  },
  getPresentedNotificationsAsync: async () => native.shown,
  dismissNotificationAsync: async (id: string) => void native.removed.push(id),
}))

const shown = (identifier: string, data: unknown, date = 1000) => ({ date, request: { identifier, content: { data } } })
const drawn = (tag: string, date?: number) =>
  shown(`expo-notifications://foreign_notifications?tag=${tag}&id=0`, { 'android.title': 'x' }, date)
const ios = (notificationId: string) => ({
  notification: null,
  aps: { 'content-available': 1 },
  data: { body: { kind: 'dismiss', notificationId }, dataString: '{}' },
})
const android = (notificationId: string, sentTime: number, shownTag?: string) => ({
  notification: null,
  sentTime,
  data: { kind: 'dismiss', notificationId, ...(shownTag ? { shownTag } : {}), dataString: '{}' },
})

let run: Task
beforeEach(async () => {
  native.shown = []
  native.removed = []
  await import('../src/ui/push-task')
  run = [...native.tasks.values()][0] as Task
})

test('removes only the notification that was read elsewhere', async () => {
  native.shown = [shown('a', { notificationId: 'read' }), shown('b', { notificationId: 'other' }), shown('c', null)]
  await run({ data: ios('read') })
  expect(native.removed).toEqual(['a'])
})

test('removes a notification Android drew in the background, but not one that came later', async () => {
  native.shown = [drawn('T-1_x', 1000), drawn('other', 1000)]
  await run({ data: android('n1', 2000, 'T-1_x') })
  expect(native.removed).toEqual(['expo-notifications://foreign_notifications?tag=T-1_x&id=0'])
  native.removed = []
  native.shown = [drawn('T-1_x', 3000)]
  await run({ data: android('n2', 2000, 'T-1_x') })
  await run({ data: android('n3', 4000) })
  expect(native.removed).toEqual([])
})

test('ignores ordinary pushes and taps', async () => {
  native.shown = [shown('a', { notificationId: 'n' })]
  for (const data of [
    { notification: {}, data: { kind: 'needsYou', notificationId: 'n' } },
    { data: { kind: 'dismiss' } },
    { actionIdentifier: 'open', notification: {} },
  ])
    expect(await run({ data })).toBe(1)
  expect(native.removed).toEqual([])
})

test('a notification that arrives after its dismissal is not shown', async () => {
  const late = { kind: 'needsYou', hostId: 'h', sessionId: 's', notificationId: 'late' }
  expect(showPush(late, '/')).toBe(true)
  await run({ data: ios('late') })
  expect(showPush(late, '/')).toBe(false)
  for (let i = 0; i < 256; i++) await run({ data: ios(`filler-${i}`) })
  expect(showPush(late, '/')).toBe(true)
})

test('an older server still gets the registration without the Apple server name', async () => {
  const bodies: unknown[] = []
  const status = { subscribed: true, ready: { ios: true, android: false } }
  const fetch = (async (_: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)))
    return bodies.length === 1
      ? Response.json({ code: 'bad_request', message: 'x' }, { status: 400 })
      : Response.json(status)
  }) as unknown as typeof globalThis.fetch
  const api = appPush(fetch, { origin: 'https://server.example.com', token: 't' } as Parameters<typeof appPush>[1])
  const old = { platform: 'ios', token: 'ab'.repeat(32), lang: 'en' } as const
  expect(await api.enable({ ...old, environment: 'production' })).toEqual(status)
  expect(bodies).toEqual([{ ...old, environment: 'production' }, old])
})
