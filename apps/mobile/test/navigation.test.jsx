// @vitest-environment jsdom
import { starter } from '@pitter/protocol'
import React, { act } from 'react'
import { createRequire } from 'node:module'
import { beforeEach, test, vi, expect } from 'vitest'
import {
  advance,
  alert,
  Box,
  button,
  click,
  content,
  Empty,
  findButton,
  Modal,
  openURL,
  pending,
  render,
  route,
  router,
  transition,
} from './native'

let phase, prefs, session, tab, Layout, Settings, applyUpdate, fetchUpdate
const leave = vi.fn()
const updates = {
  isEnabled: true,
  isEmbeddedLaunch: true,
  createdAt: null,
  checkForUpdateAsync: vi.fn(),
  fetchUpdateAsync: vi.fn(),
  reloadAsync: vi.fn(),
  useUpdates: vi.fn(),
}
vi.mock('../src/ui/bug-report', () => ({ BugReport: Empty, ReportHosts: React.createContext(undefined) }))
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
const writePrefs = vi.fn((text) => {
  prefs = text
})
vi.mock('../src/state/device-storage', () => ({
  deviceStorage: {
    readPrefs: () => prefs,
    write: (name, text) => {
      if (name === 'prefs.json') writePrefs(text)
    },
  },
}))
vi.mock('expo-updates', () => updates)
vi.mock('../src/connection/provider', () => ({
  appVersion: '1.2.3',
  ConnectionProvider: Box,
  useConnection: () => ({
    session,
    leave,
    phase: phase ?? { kind: session.kind === 'paired' ? 'connected' : 'idle' },
    lists: { hosts: [], trees: {} },
  }),
}))
vi.mock('../src/ui/app-lock', () => ({
  appLock: { locked: false },
  AppLockGate: Box,
  CoveredModal: Modal,
  AppLockCard: Empty,
}))
vi.mock('../src/ui/push', () => ({ PushListener: () => <span>listener</span>, PushCard: Empty }))
vi.mock('../src/ui/error-boundary', () => ({ NativeRecovery: Box, log: [] }))
vi.mock('../src/ui/awake', () => ({ AwakeCard: Empty }))
vi.mock('../src/ui/skin', () => ({ SkinCard: Empty }))
vi.mock('../src/ui/columns', () => ({
  WindowInsetsProvider: Box,
  StripProvider: Box,
  ColumnsProvider: ({ value, children }) => <div data-columns={value}>{children}</div>,
  SidePane: Box,
  WorkPane: Box,
  usePlace: () => ({ list: tab }),
}))
vi.mock('../src/ui/rail', () => ({ Rail: () => <span>rail</span> }))
vi.mock('../app/(tabs)/index', () => ({ default: () => <input aria-label="home search" /> }))
vi.mock('../app/(tabs)/activity', () => ({ default: () => <span>activity list</span> }))
vi.mock('../app/(tabs)/dms', () => ({ default: () => <span>dm list</span> }))
vi.mock('../app/(tabs)/more', () => ({ default: Empty }))
vi.mock('../app/tickets', () => ({ default: Empty }))
const paired = { kind: 'paired', credentials: { deviceName: 'Test phone', origin: 'https://host.invalid' } }
beforeEach(async () => {
  vi.resetModules()
  session = paired
  prefs = null
  phase = undefined
  tab = 'index'
  updates.isEnabled = true
  updates.isEmbeddedLaunch = true
  updates.createdAt = null
  updates.useUpdates.mockReturnValue({ isUpdatePending: false })
  updates.checkForUpdateAsync.mockResolvedValue({ isAvailable: false })
  ;({ default: Layout } = await import('../app/_layout'))
  ;({ default: Settings } = await import('../app/settings'))
  ;({ applyUpdate, fetchUpdate } = await import('../src/updates'))
})
const routes = () => Array.from(document.querySelectorAll('[data-route]'), (el) => el.dataset.route)
const columns = () => document.querySelector('[data-columns]').dataset.columns
test('loading exposes only the accessible splash, then unpaired users can reach pairing, the tour and privacy', async () => {
  session = { kind: 'loading' }
  route.width = 1200
  // Metro handles static require() of image assets. Supply only the icon in this test's Node module cache.
  const require = createRequire(import.meta.url)
  const icon = require.resolve('../assets/icon-foreground.png')
  const old = require.cache[icon]
  require.cache[icon] = { loaded: true, exports: { uri: 'icon.png' } }
  try {
    await render(<Layout />)
    expect(document.querySelector('img').getAttribute('aria-label')).toBe('Pitter. common.loading')
    expect(routes()).toEqual([])
    expect(content()).not.toContain('listener')
  } finally {
    if (old) require.cache[icon] = old
    else delete require.cache[icon]
  }
  session = { kind: 'unpaired', revoked: false }
  await render(<Layout />)
  expect(routes()).toEqual(['connect', 'pair', 'tour', 'privacy'])
  expect(columns()).toBe('one')
  expect(content()).not.toContain('rail')
  expect(document.querySelector('img')).toBeNull()
})
test.each([
  [640, 'one'],
  [641, 'one'],
  [700, 'split'],
  [899, 'split'],
  [900, 'split'],
])('paired navigation at %i uses %s columns', async (width, mode) => {
  route.width = width
  await render(<Layout />)
  expect(columns()).toBe(mode)
  expect(routes()).toContain('(tabs)')
  expect(routes()).toContain('session/[host]/[id]')
  expect(routes()).toContain('approval/[id]')
  expect(routes()).toContain('control/[id]')
  expect(routes()).toContain('reply/[host]/[id]')
  expect(routes()).not.toContain('connect')
  expect(routes()).not.toContain('pair')
  expect(document.querySelector('[data-route=answer]').dataset.presentation).toBe('modal')
  expect(content()).toContain('listener')
  expect(content().includes('rail')).toBe(mode === 'split')
  expect(!!document.querySelector('input')).toBe(mode === 'split')
})
test('split lists retain local search on tab switches but are removed on revocation', async () => {
  route.width = 1000
  await render(<Layout />)
  const home = document.querySelector('input')
  home.value = 'draft search'
  tab = 'dms'
  await render(<Layout />)
  expect(content()).toContain('dm list')
  expect(content()).not.toContain('activity list')
  tab = 'index'
  await render(<Layout />)
  expect(document.querySelector('input').value).toBe('draft search')
  session = { kind: 'unpaired', revoked: true }
  await render(<Layout />)
  expect(routes()).toEqual(['connect', 'pair', 'tour', 'privacy'])
  expect(content()).not.toContain('listener')
  expect(document.querySelector('input')).toBeNull()
})
test.each([true, false])(
  'settings unpairs only after destructive confirmation, server reachable=%s',
  async (reachable) => {
    route.params = { page: 'connection' }
    leave.mockResolvedValueOnce(reachable)
    await render(<Settings />)
    expect(content()).toContain('host.invalid')
    expect(content()).not.toContain('https://')
    expect(content()).toContain('Test phone')
    expect(content()).not.toContain('1.2.3')
    await click('settings.unpair')
    expect(leave).not.toHaveBeenCalled()
    const [title, help, actions] = alert.mock.calls[0]
    expect([title, help]).toEqual(['settings.unpairTitle', 'settings.unpairHelp'])
    expect(actions[0]).toEqual({ text: 'settings.cancel', style: 'cancel' })
    expect(actions[1]).toMatchObject({ text: 'settings.unpair', style: 'destructive' })
    await act(async () => actions[1].onPress())
    expect(leave).toHaveBeenCalledOnce()
    expect(button('settings.unpair').disabled).toBe(true)
    expect(alert).toHaveBeenCalledTimes(reachable ? 1 : 2)
    if (!reachable)
      expect(alert).toHaveBeenLastCalledWith('settings.unpair', 'settings.unpairOffline', [{ text: 'settings.ok' }])
  },
)
test('settings keeps phone controls and leaves operational editors off the phone', async () => {
  await render(<Settings />)
  for (const label of [
    'bot.manage',
    'logs.open',
    'draft.title',
    'projectHub.title',
    'maintenance.open',
    'settings.unpair',
  ]) {
    expect(findButton(label)).toBeUndefined()
  }
  for (const page of ['notifications', 'display', 'connection', 'about']) {
    await click('settings.' + page)
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/settings', params: { page } })
  }
  route.params = { page: 'connection' }
  await render(<Settings />)
  await click('admin.open')
  expect(router.push).toHaveBeenLastCalledWith('/admin')
  session = { kind: 'unpaired' }
  await render(<Settings />)
  expect(content()).toBe('')
})
test('manual update check prevents duplicate requests and handles no update', async () => {
  route.params = { page: 'about' }
  const reply = pending()
  updates.checkForUpdateAsync.mockReturnValueOnce(reply.promise)
  await render(<Settings />)
  await click('update.check')
  expect(button('update.check').disabled).toBe(true)
  await click('update.check')
  expect(updates.checkForUpdateAsync).toHaveBeenCalledOnce()
  await act(async () => reply.resolve({ isAvailable: false }))
  expect(content()).toContain('update.latest')
  expect(updates.fetchUpdateAsync).not.toHaveBeenCalled()
})
test('an update failure warns once and allows retry before showing pending status', async () => {
  route.params = { page: 'about' }
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  updates.checkForUpdateAsync.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ isAvailable: true })
  await render(<Settings />)
  await click('update.check')
  expect(content()).toContain('update.failed')
  expect(warn).toHaveBeenCalledOnce()
  await click('update.check')
  expect(content()).not.toContain('update.failed')
  expect(updates.fetchUpdateAsync).toHaveBeenCalledOnce()
  updates.useUpdates.mockReturnValue({ isUpdatePending: true })
  await render(<Settings />)
  expect(button('update.restartNow')).toBeDefined()
  expect(findButton('update.check')).toBeUndefined()
  expect(updates.reloadAsync).not.toHaveBeenCalled()
})
test.each([{ isAvailable: true }, { isAvailable: false, isRollBackToEmbedded: true }])(
  'a download or rollback waits for explicit application: %j',
  async (found) => {
    updates.checkForUpdateAsync.mockResolvedValueOnce(found)
    expect(await fetchUpdate()).toBe('ready')
    expect(updates.fetchUpdateAsync).toHaveBeenCalledOnce()
    expect(updates.reloadAsync).not.toHaveBeenCalled()
    await applyUpdate()
    expect(updates.reloadAsync).toHaveBeenCalledOnce()
  },
)
test('foreground checks use the ten-minute boundary and clean up their native listener', async () => {
  await render(<Layout />)
  await advance(599999)
  await transition('active')
  expect(updates.checkForUpdateAsync).not.toHaveBeenCalled()
  await advance(1)
  await transition('background')
  expect(updates.checkForUpdateAsync).not.toHaveBeenCalled()
  await transition('active')
  await transition('active')
  expect(updates.checkForUpdateAsync).toHaveBeenCalledOnce()
  await render(null)
  await advance(600000)
  await transition('active')
  expect(updates.checkForUpdateAsync).toHaveBeenCalledOnce()
})
test('a build without OTA support never checks or offers a manual check', async () => {
  route.params = { page: 'about' }
  updates.isEnabled = false
  updates.useUpdates.mockReturnValue({ isUpdatePending: true })
  await render(
    <>
      <Layout />
      <Settings />
    </>,
  )
  expect(findButton('update.check')).toBeUndefined()
  expect(findButton('update.restartNow')).toBeUndefined()
  await advance(600000)
  await transition('active')
  expect(updates.checkForUpdateAsync).not.toHaveBeenCalled()
})

test.each([
  [paired, '/(tabs)'],
  [{ kind: 'unpaired' }, '/connect'],
])('unknown routes return to the available home screen', async (state, destination) => {
  session = state
  const { default: NotFound } = await import('../app/+not-found')
  await render(<NotFound />)
  expect(content()).toContain('errors.notFound')
  await click('common.home')
  expect(router.replace).toHaveBeenCalledWith(destination)
})

test('privacy is available before and after pairing, but the tour is only available before pairing', async () => {
  route.params = { page: 'about' }
  await render(<Layout />)
  expect(routes()).toContain('privacy')
  expect(routes()).not.toContain('tour')
  await render(<Settings />)
  expect(content()).toContain('1.2.3')
  await click('privacy.title')
  expect(router.push).toHaveBeenCalledWith('/privacy')
})

test('the phone reads drafts on demand without posting an edit', async () => {
  const request = vi.fn(
    async () =>
      new Response(
        JSON.stringify({ personal: { handoff: { language: 'ko', style: 'brief', body: 'next command' } } }),
        { headers: { 'content-type': 'application/json' } },
      ),
  )
  const locale = await import('../src/i18n')
  const initial = locale.lang
  Object.assign(locale, { lang: 'ko' })
  vi.stubGlobal('fetch', request)
  try {
    const { TemplateCard } = await import('../src/ui/templates')
    await render(<TemplateCard />)
    await click('draft.title')
    expect(request).not.toHaveBeenCalled()
    await click('draft.personal')
    expect(content()).toContain('next command')
    expect(content()).toContain(starter('brief_share', 'ko').body.split('\n')[0])
    expect(content()).toContain(starter('structured_report', 'ko').body.split('\n')[0])
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      'https://host.invalid/api/v1/templates',
      expect.objectContaining({ method: 'POST' }),
    )
  } finally {
    Object.assign(locale, { lang: initial })
    vi.unstubAllGlobals()
  }
})

test('vibration is enabled by default and a failed save preserves the selection', async () => {
  await render(<Settings />)
  expect(button('settings.haptics').getAttribute('aria-pressed')).toBe('true')
  await click('settings.haptics')
  expect(JSON.parse(prefs).haptics).toBe(false)
  writePrefs.mockImplementationOnce(() => {
    throw new Error('storage')
  })
  await click('settings.haptics')
  expect(content()).toContain('settings.hapticsFailed')
  expect(button('settings.haptics').getAttribute('aria-pressed')).toBe('false')
})

test('only paired pages show a pending update outside navigation and reopen without fetching', async () => {
  updates.useUpdates.mockReturnValue({ isUpdatePending: true })
  session = { kind: 'unpaired' }
  await render(<Layout />)
  expect(content()).not.toContain('update.banner.title')
  session = paired
  await render(<Layout />)
  expect(content()).toContain('update.banner.title')
  expect(button('update.restartNow').closest('nav')).toBeNull()
  await click('update.restartNow')
  expect(updates.reloadAsync).toHaveBeenCalledOnce()
  expect(updates.checkForUpdateAsync).not.toHaveBeenCalled()
})

test('available update downloads before reload and disables both actions', async () => {
  const download = pending()
  updates.useUpdates.mockReturnValue({ isUpdateAvailable: true })
  updates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true })
  updates.fetchUpdateAsync.mockReturnValueOnce(download.promise)
  await render(<Layout />)
  await click('update.restartNow')
  expect(button('update.fetching').disabled).toBe(true)
  expect(button('update.later').disabled).toBe(true)
  expect(updates.reloadAsync).not.toHaveBeenCalled()
  await act(async () => download.resolve({ isNew: true }))
  expect(updates.reloadAsync).toHaveBeenCalledOnce()
})

test('Later survives remount, follows the downloaded ID and expires after one day', async () => {
  const day = 86_400_000
  updates.useUpdates.mockReturnValue({ isUpdateAvailable: true, availableUpdate: { updateId: 'a' } })
  await render(<Layout />)
  await click('update.later')
  expect(JSON.parse(prefs).updateSnooze).toEqual({ id: 'a', until: Date.now() + day })
  expect(findButton('update.later')).toBeUndefined()
  await render(null)
  updates.useUpdates.mockReturnValue({ isUpdatePending: true, downloadedUpdate: { updateId: 'a' } })
  await render(<Layout />)
  await advance(day - 1)
  expect(findButton('update.later')).toBeUndefined()
  updates.useUpdates.mockReturnValue({ isUpdatePending: true, downloadedUpdate: { updateId: 'b' } })
  await render(<Layout />)
  expect(button('update.later')).toBeDefined()
  updates.useUpdates.mockReturnValue({ isUpdatePending: true, downloadedUpdate: { updateId: 'a' } })
  await render(<Layout />)
  expect(findButton('update.later')).toBeUndefined()
  await advance(1)
  expect(button('update.later')).toBeDefined()
})

test('only outdated_app blocks, even with a snoozed download, with no dismiss action', async () => {
  updates.useUpdates.mockReturnValue({ isUpdatePending: true })
  phase = { kind: 'offline', reason: 'outdated_server' }
  await render(<Layout />)
  expect(document.querySelector('section')).toBeNull()
  await click('update.later')
  phase = { kind: 'offline', reason: 'outdated_app' }
  await render(<Layout />)
  expect(document.querySelector('section').textContent).toContain('update.required.title')
  expect(document.querySelectorAll('button')).toHaveLength(1)
  await click('update.required.action')
  expect(updates.reloadAsync).toHaveBeenCalledOnce()
  expect(openURL).not.toHaveBeenCalled()
})

test('required update tries OTA before Android store and offers another check if both links fail', async () => {
  phase = { kind: 'offline', reason: 'outdated_app' }
  openURL.mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new Error())
  await render(<Layout />)
  await click('update.required.action')
  expect(updates.checkForUpdateAsync).toHaveBeenCalledOnce()
  expect(openURL.mock.calls).toEqual([
    ['market://details?id=dev.pitter.mobile'],
    ['https://play.google.com/store/apps/details?id=dev.pitter.mobile'],
  ])
  expect(content()).toContain('update.storeHint')
  updates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true })
  await click('update.retry')
  expect(updates.fetchUpdateAsync).toHaveBeenCalledOnce()
  expect(updates.reloadAsync).toHaveBeenCalledOnce()
})

test('without an iOS store ID or OTA support the blocking prompt stays open with retry instructions', async () => {
  const { Platform } = await import('react-native')
  const os = Platform.OS
  try {
    Platform.OS = 'ios'
    updates.isEnabled = false
    phase = { kind: 'offline', reason: 'outdated_app' }
    await render(<Layout />)
    await click('update.required.action')
    expect(content()).toContain('update.storeHint')
    expect(button('update.retry').disabled).toBe(false)
    expect(openURL).not.toHaveBeenCalled()
    expect(updates.checkForUpdateAsync).not.toHaveBeenCalled()
  } finally {
    Platform.OS = os
  }
})

test('the saved deadline follows the device clock on resume', async () => {
  const until = Date.now() + 1000
  prefs = JSON.stringify({ updateSnooze: { id: 'a', until } })
  updates.useUpdates.mockReturnValue({ isUpdatePending: true, downloadedUpdate: { updateId: 'a' } })
  await render(<Layout />)
  vi.setSystemTime(until - 2000)
  await advance(1000)
  expect(findButton('update.later')).toBeUndefined()
  await transition('background')
  vi.setSystemTime(until)
  await transition('active')
  expect(button('update.later')).toBeDefined()
})
