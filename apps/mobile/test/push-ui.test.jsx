// @vitest-environment jsdom
import React, { act } from 'react'
import { test, expect, vi, beforeEach } from 'vitest'
import {
  alert,
  render,
  route,
  router,
  settings,
  content,
  button,
  click,
  findButton,
  pending,
  transition,
} from './native'
import { RequestFailed } from '../src/connection/api'

const api = { preferences: vi.fn(), enable: vi.fn(), disable: vi.fn(), status: vi.fn(), test: vi.fn() }
const notifications = {
  DEFAULT_ACTION_IDENTIFIER: 'open',
  AndroidImportance: { LOW: 4, DEFAULT: 5, HIGH: 6 },
  setNotificationHandler: vi.fn(),
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  setNotificationCategoryAsync: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  getDevicePushTokenAsync: vi.fn(),
  addPushTokenListener: vi.fn(),
  clearLastNotificationResponse: vi.fn(),
  useLastNotificationResponse: vi.fn(),
  getLastNotificationResponse: vi.fn(),
}
const appleEnvironment = vi.fn()
let connection, enabled, handler, PushCard, PushListener
const save = vi.fn((value) => {
  enabled = value
})
vi.mock('expo-notifications', () => notifications)
vi.mock('expo-application', () => ({ getIosPushNotificationServiceEnvironmentAsync: appleEnvironment }))
vi.mock('../src/connection/provider', () => ({ useConnection: () => connection }))
vi.mock('../src/state/device-prefs', () => ({ pushOn: () => enabled, savePushOn: save }))
vi.mock('../src/connection/push', () => ({ appPush: () => api }))

const status = { ready: { android: true, ios: true }, subscribed: false }
const subscribed = { ...status, subscribed: true }
const notification = (data) => ({ request: { content: { data } } })
const tap = (data, actionIdentifier = 'open') =>
  notifications.useLastNotificationResponse.mockReturnValue({ actionIdentifier, notification: notification(data) })
const registration = { platform: 'android', token: '123', lang: 'en' }

beforeEach(async () => {
  enabled = false
  connection = { lists: {}, phase: { kind: 'connected' }, session: { kind: 'paired', credentials: { token: 't' } } }
  notifications.useLastNotificationResponse.mockReturnValue(null)
  notifications.getLastNotificationResponse.mockReturnValue(null)
  notifications.getPermissionsAsync.mockResolvedValue({ granted: true })
  notifications.requestPermissionsAsync.mockResolvedValue({ granted: true })
  notifications.getDevicePushTokenAsync.mockResolvedValue({ data: 123 })
  notifications.addPushTokenListener.mockReturnValue({ remove: () => {} })
  appleEnvironment.mockResolvedValue('production')
  api.preferences.mockRejectedValue(new RequestFailed('refused'))
  api.status.mockResolvedValue(status)
  api.enable.mockResolvedValue(subscribed)
  api.disable.mockResolvedValue(status)
  api.test.mockResolvedValue(undefined)
  ;({ PushCard, PushListener } = await import('../src/ui/push'))
  handler ??= notifications.setNotificationHandler.mock.calls[0][0].handleNotification
})
test.each([
  [{ space: 'sp_a' }, '/browser/sp_a'],
  [{ hostId: 'h', sessionId: 's' }, '/session/h/s'],
  [{ run: 'a/b?' }, '/run/a%2Fb%3F'],
  [{ kind: 'test' }, '/settings'],
  [undefined, '/activity'],
])('a default tap opens its destination once and clears the response %j', async (data, path) => {
  tap(data)
  await render(<PushListener />)
  await render(<PushListener />)
  expect(notifications.clearLastNotificationResponse).toHaveBeenCalledOnce()
  expect(router.navigate).toHaveBeenCalledExactlyOnceWith(path)
  expect(router.navigate).toHaveBeenCalledBefore(notifications.clearLastNotificationResponse)
})
test('Android keeps a cold start tap until the navigator is ready', async () => {
  route.ready = false
  tap({ kind: 'workDone', hostId: 'h', sessionId: 's', turnId: 't' })
  await render(<PushListener />)
  expect(notifications.clearLastNotificationResponse).not.toHaveBeenCalled()
  expect(router.navigate).not.toHaveBeenCalled()
  route.ready = true
  await render(<PushListener />)
  expect(router.navigate).toHaveBeenCalledExactlyOnceWith('/session/h/s?turnId=t')
})
test('Android recovers a missed tap on resume and ignores its delayed event', async () => {
  await render(<PushListener />)
  await transition('background')
  const data = { kind: 'needsYou', hostId: 'h', sessionId: 's', askId: 'q' }
  notifications.getLastNotificationResponse.mockReturnValueOnce({
    actionIdentifier: 'open',
    notification: notification(data),
  })
  await transition('active')
  expect(router.navigate).toHaveBeenCalledExactlyOnceWith('/reply/h/s?askId=q')
  tap(data)
  await render(<PushListener />)
  expect(router.navigate).toHaveBeenCalledOnce()
})
test('Android waits for the app to resume when the tap arrives first', async () => {
  await transition('background')
  tap({ run: 'r' })
  await render(<PushListener />)
  expect(notifications.clearLastNotificationResponse).not.toHaveBeenCalled()
  expect(router.navigate).not.toHaveBeenCalled()
  await transition('active')
  expect(router.navigate).toHaveBeenCalledExactlyOnceWith('/run/r')
})
test('dismissal does not consume a response or navigate, but a later tap still opens', async () => {
  tap({ space: 's' }, 'dismiss')
  await render(<PushListener />)
  expect(notifications.clearLastNotificationResponse).not.toHaveBeenCalled()
  expect(router.navigate).not.toHaveBeenCalled()
  tap({ space: 's' })
  await render(<PushListener />)
  expect(router.navigate).toHaveBeenCalledExactlyOnceWith('/browser/s')
})
test('foreground presentation follows the current path except for explicit tests', async () => {
  route.path = '/browser/a'
  await render(<PushListener />)
  const presentation = (show) => ({
    shouldShowBanner: show,
    shouldShowList: show,
    shouldPlaySound: false,
    shouldSetBadge: false,
  })
  expect(await handler(notification({ space: 'a' }))).toEqual(presentation(false))
  expect(await handler(notification({ space: 'b' }))).toEqual(presentation(true))
  route.path = '/settings'
  await render(<PushListener />)
  expect(await handler(notification({ space: 'a' }))).toEqual(presentation(true))
  expect(await handler(notification({ kind: 'test' }))).toEqual(presentation(true))
})
test('Android renewal creates a channel before reading the token and repeats only after reconnect', async () => {
  enabled = true
  await render(<PushListener />)
  await render(<PushListener />)
  expect(notifications.setNotificationChannelAsync.mock.calls.map(([id]) => id)).toEqual([
    'default',
    'needsYou',
    'workDone',
    'failed',
    'approval',
    'pr',
    'workflow',
    'usage',
    'bell',
  ])
  expect(notifications.setNotificationChannelAsync).toHaveBeenCalledWith('default', {
    name: 'Pitter',
    importance: 6,
  })
  const channel = (id) => notifications.setNotificationChannelAsync.mock.calls.find(([name]) => name === id)[1]
  expect(channel('pr')).toEqual({ name: 'push.pr', importance: 5, enableVibrate: false })
  expect(channel('usage')).toEqual({ name: 'push.usage', importance: 4 })
  for (const id of ['needsYou', 'approval', 'workflow', 'bell']) expect(channel(id).importance).toBe(6)
  expect(notifications.setNotificationChannelAsync).toHaveBeenCalledBefore(notifications.getDevicePushTokenAsync)
  expect(api.enable).toHaveBeenCalledExactlyOnceWith(registration)
  connection.phase.kind = 'offline'
  await render(<PushListener />)
  expect(api.enable).toHaveBeenCalledOnce()
  notifications.getDevicePushTokenAsync.mockResolvedValueOnce({ data: 'changed' })
  connection.phase.kind = 'connected'
  await render(<PushListener />)
  expect(api.enable).toHaveBeenCalledTimes(2)
  expect(api.enable).toHaveBeenLastCalledWith({ ...registration, token: 'changed' })
  expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})
test.each(['disabled', 'unpaired', 'offline', 'denied'])('no renewal when %s', async (reason) => {
  enabled = reason !== 'disabled'
  if (reason === 'unpaired') connection.session = { kind: 'unpaired' }
  if (reason === 'offline') connection.phase.kind = 'offline'
  if (reason === 'denied') notifications.getPermissionsAsync.mockResolvedValueOnce({ granted: false })
  await render(<PushListener />)
  expect(notifications.getPermissionsAsync).toHaveBeenCalledTimes(reason === 'denied' ? 1 : 0)
  expect(notifications.getDevicePushTokenAsync).not.toHaveBeenCalled()
  expect(api.enable).not.toHaveBeenCalled()
})
test('temporary renewal failure is noted but does not unregister or disable the preference', async () => {
  const note = vi.spyOn(console, 'info').mockImplementation(() => {})
  const error = new RequestFailed('unreachable')
  enabled = true
  api.enable.mockRejectedValueOnce(error)
  await render(<PushListener />)
  expect(note).toHaveBeenCalledWith(expect.stringContaining('renew'), error)
  expect(api.disable).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(enabled).toBe(true)
})
test('a dismissal is never shown and never opens a screen', async () => {
  tap({ kind: 'dismiss', notificationId: 'n' })
  await render(<PushListener />)
  expect(router.navigate).not.toHaveBeenCalled()
  expect(await handler(notification({ kind: 'dismiss', notificationId: 'n' }))).toMatchObject({
    shouldShowBanner: false,
    shouldShowList: false,
  })
})
test('failed notification load explains how to retry and recovers on reconnect', async () => {
  api.status.mockRejectedValueOnce(new RequestFailed('refused'))
  await render(<PushCard />)
  expect(content()).toContain('push.readFailed')
  connection.phase.kind = 'offline'
  await render(<PushCard />)
  expect(api.status).toHaveBeenCalledOnce()
  connection.phase.kind = 'connected'
  await render(<PushCard />)
  expect(api.status).toHaveBeenCalledTimes(2)
  expect(content()).toContain('push.title')
})
test('an unavailable service never prompts for permission, but allows an existing subscription to be disabled', async () => {
  const ready = { android: false, ios: false }
  api.status.mockResolvedValueOnce({ ...status, ready })
  await render(<PushCard />)
  expect(button('push.title').disabled).toBe(true)
  expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled()
  await render(null)
  enabled = true
  api.status.mockResolvedValueOnce({ ...subscribed, ready })
  await render(<PushCard />)
  await click('push.title')
  expect(api.disable).toHaveBeenCalledOnce()
})

test('missing Android key explains the missing test action even if iOS is ready', async () => {
  enabled = true
  api.status.mockResolvedValueOnce({ ...subscribed, ready: { android: false, ios: true } })
  await render(<PushCard />)
  expect(content()).toContain('push.noKeyAndroid')
  expect(content()).not.toContain('push.noKeyIos')
  expect(findButton('push.test')).toBeUndefined()
})
test('permission denial offers OS settings and allows a later successful attempt', async () => {
  notifications.requestPermissionsAsync.mockResolvedValueOnce({ granted: false })
  await render(<PushCard />)
  await click('push.title')
  expect(content()).toContain('push.denied')
  expect(notifications.getDevicePushTokenAsync).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  await click('push.settings')
  expect(settings).toHaveBeenCalledOnce()
  await click('push.title')
  expect(content()).not.toContain('push.denied')
  expect(findButton('push.settings')).toBeUndefined()
  expect(save).toHaveBeenCalledWith(true)
})
test('unavailable native token never reaches the server', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  notifications.getDevicePushTokenAsync.mockRejectedValueOnce(new Error('unsupported'))
  await render(<PushCard />)
  await click('push.title')
  expect(warn).toHaveBeenCalledOnce()
  expect(content()).toContain('push.noToken')
  expect(api.enable).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})
test('only successful server changes persist, and a busy toggle cannot submit twice', async () => {
  const change = pending()
  api.enable.mockReturnValueOnce(change.promise)
  await render(<PushCard />)
  await click('push.title')
  expect(button('push.title').disabled).toBe(true)
  await click('push.title')
  expect(api.enable).toHaveBeenCalledExactlyOnceWith(registration)
  expect(save).not.toHaveBeenCalled()
  await act(async () => change.resolve(subscribed))
  expect(save).toHaveBeenCalledExactlyOnceWith(true)
  expect(button('push.title').getAttribute('aria-pressed')).toBe('true')
  await click('push.test')
  expect(api.test).toHaveBeenCalledOnce()
  expect(content()).toContain('push.sent')
  await click('push.title')
  expect(api.disable).toHaveBeenCalledOnce()
  expect(save.mock.calls).toEqual([[true], [false]])
  expect(findButton('push.test')).toBeUndefined()
  expect(content()).not.toContain('push.sent')
})
test.each(['enable', 'disable', 'test'])(
  'a failed %s reports the correct error and leaves registration unchanged',
  async (action) => {
    enabled = action !== 'enable'
    api.status.mockResolvedValueOnce(enabled ? subscribed : status)
    api[action].mockRejectedValueOnce(new RequestFailed('refused'))
    await render(<PushCard />)
    await click(action === 'test' ? 'push.test' : 'push.title')
    expect(content()).toContain(action === 'test' ? 'push.testFailed' : 'push.failed')
    expect(save).not.toHaveBeenCalled()
    expect(button('push.title').disabled).toBe(false)
    expect(button('push.title').getAttribute('aria-pressed')).toBe(String(enabled))
  },
)
test('a slow status response cannot undo a newer toggle', async () => {
  const slow = pending()
  await render(<PushCard />)
  connection.phase.kind = 'offline'
  await render(<PushCard />)
  expect(button('push.title').disabled).toBe(true)
  api.status.mockReturnValueOnce(slow.promise)
  connection.phase.kind = 'connected'
  await render(<PushCard />)
  await click('push.title')
  await act(async () => slow.resolve(status))
  expect(button('push.title').getAttribute('aria-pressed')).toBe('true')
  expect(button('push.test').disabled).toBe(false)
})

test('iOS shows its own key warning and registers the APNs token without Android channel setup', async () => {
  const { Platform } = await import('react-native')
  const os = Platform.OS
  try {
    Platform.OS = 'ios'
    vi.resetModules()
    const { PushCard: IOSCard } = await import('../src/ui/push')
    api.status.mockResolvedValueOnce({ ...status, ready: { android: true, ios: false } })
    await render(<IOSCard />)
    expect(content()).toContain('push.noKeyIos')
    expect(content()).not.toContain('push.noKeyAndroid')
    await render(null)
    await render(<IOSCard />)
    expect(content()).not.toContain('push.noKeyIos')
    await click('push.title')
    for (const [category, actions] of notifications.setNotificationCategoryAsync.mock.calls) {
      expect(actions.map((a) => a.identifier)).toEqual([category === 'approvalOnce' ? 'approve' : 'review', 'deny'])
      for (const a of actions)
        expect(a.options).toMatchObject({ isAuthenticationRequired: true, opensAppToForeground: true })
    }
    expect(notifications.setNotificationCategoryAsync).toHaveBeenCalledTimes(2)
    expect(api.enable).toHaveBeenCalledExactlyOnceWith({
      platform: 'ios',
      token: '123',
      lang: 'en',
      environment: 'production',
    })
    expect(notifications.setNotificationChannelAsync).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledWith(true)
  } finally {
    Platform.OS = os
    vi.resetModules()
  }
})

test('a question opens the targeted reply screen without embedding a command', async () => {
  tap({ kind: 'needsYou', hostId: 'h', sessionId: 's/x', detail: 'hidden' })
  await render(<PushListener />)
  expect(router.navigate).toHaveBeenCalledExactlyOnceWith('/reply/h/s%2Fx')
})

vi.mock('../src/ui/app-lock', () => ({ LockedDoor: ({ children }) => children }))
const decide = vi.fn()
vi.mock('../src/connection/approvals', () => ({
  approvalApi: () => ({
    decide,
    preview: async () => ({
      id: 'unit',
      token: 'preview',
      digest: 'digest',
      target: 'Notes',
      summary: 'Review',
      impact: 'Change notes',
      state: 'pending',
      expiresAt: new Date(new Date().getFullYear(), 0, 3, 15, 4, 59).getTime(),
    }),
  }),
}))
test('a locked decision opens admin access and waits for another deliberate tap', async () => {
  const { default: Approval } = await import('../app/approval/[id]')
  route.params = { id: 'unit' }
  const { RequestFailed: Failure } = await import('../src/connection/api')
  decide.mockRejectedValueOnce(new Failure('refused', undefined, 'locked', 403))
  await render(<Approval />)
  await click('approval.approve')
  expect(router.push).toHaveBeenCalledWith('/admin')
  await render(<Approval />)
  expect(content()).toContain('Change notes')
  expect(decide).toHaveBeenCalledTimes(1)
})

test('the pending review labels its deadline without seconds', async () => {
  const { default: Approval } = await import('../app/approval/[id]')
  route.params = { id: 'unit' }
  connection.lists = {}
  await render(<Approval />)
  expect(content()).toContain('approval.expiresAt Jan 3, 3:04 PM')
  connection.session = { kind: 'unpaired' }
  await render(<Approval />)
  expect(content()).toBe('/connect')
})

test('an iOS approval action cannot replay on unlock or reconnect, and question taps stay separate', async () => {
  const { Platform } = await import('react-native')
  const os = Platform.OS
  const decision = vi.fn().mockResolvedValue(true)
  const id = '0d03c1ed-6e85-41c3-8d80-679a00243e11'
  try {
    Platform.OS = 'ios'
    vi.resetModules()
    vi.doMock('../src/connection/approvals', () => ({ notificationDecision: decision }))
    const { PushListener: Listener } = await import('../src/ui/push')
    const approve = (identifier) =>
      notifications.useLastNotificationResponse.mockReturnValue({
        actionIdentifier: 'approve',
        notification: { request: { identifier, content: { data: { kind: 'approval', approvalId: id } } } },
      })
    approve('locked')
    await render(<Listener locked={() => true} />)
    await render(<Listener locked={() => false} />)
    expect(router.navigate).toHaveBeenCalledWith('/approval/' + id)
    connection.phase.kind = 'offline'
    approve('offline')
    await render(<Listener />)
    connection.phase.kind = 'connected'
    await render(<Listener />)
    tap({ kind: 'needsYou', hostId: 'h', sessionId: 's' }, 'approve')
    await render(<Listener />)
    expect(decision).not.toHaveBeenCalled()
    expect(alert).toHaveBeenCalledTimes(2)
    alert.mockClear()
    approve('fresh')
    await render(<Listener />)
    await render(<Listener locked={() => false} />)
    expect(decision).toHaveBeenCalledExactlyOnceWith(
      fetch,
      connection.session.credentials,
      id,
      'approve',
      expect.any(Function),
    )
    expect(alert).not.toHaveBeenCalled()
    decision.mockRejectedValueOnce(new Error('offline'))
    approve('failed')
    await render(<Listener />)
    expect(alert).toHaveBeenCalledExactlyOnceWith('approval.decisionFailed')
    decision.mockResolvedValueOnce(false)
    approve('expired')
    await render(<Listener />)
    expect(alert).toHaveBeenCalledTimes(2)
    const stillActive = decision.mock.calls[0][4]
    expect(stillActive()).toBe(true)
    connection.phase = { kind: 'disconnected' }
    await render(<Listener />)
    expect(stillActive()).toBe(false)
  } finally {
    Platform.OS = os
    vi.doUnmock('../src/connection/approvals')
    vi.resetModules()
  }
})

test('only a capable server shows disclosure choices and only the selected value is saved', async () => {
  await render(<PushCard />)
  expect(content()).not.toContain('push.level')
  await render(null)
  api.preferences
    .mockResolvedValueOnce({ level: 'summary', failed: false })
    .mockResolvedValueOnce({ level: 'minimal', failed: false })
  await render(<PushCard />)
  expect(content()).toContain('push.detail')
  await click('push.minimal')
  expect(api.preferences).toHaveBeenLastCalledWith({ level: 'minimal' })
})
test('a locked tap retains the question anchor without answering', async () => {
  tap({ kind: 'needsYou', hostId: 'h', sessionId: 's', askId: 'q' })
  await render(<PushListener locked={() => true} />)
  expect(router.navigate).toHaveBeenCalledExactlyOnceWith('/reply/h/s?askId=q')
})

test('a replacement can reuse the notification ID and still open the newest session', async () => {
  tap({ kind: 'workDone', hostId: 'h', sessionId: 'first', turnId: 'a' })
  await render(<PushListener />)
  tap({ kind: 'workDone', hostId: 'h', sessionId: 'latest', turnId: 'b' })
  await render(<PushListener />)
  expect(router.navigate.mock.calls).toEqual([['/session/h/first?turnId=a'], ['/session/h/latest?turnId=b']])
})

test('late preferences remain visible after subscription changes', async () => {
  const slow = pending()
  api.preferences.mockReturnValueOnce(slow.promise)
  await render(<PushCard />)
  await click('push.title')
  expect(api.enable).toHaveBeenCalled()
  await act(async () => slow.resolve({ level: 'summary', failed: false }))
  expect(content()).toContain('push.detail')
})
