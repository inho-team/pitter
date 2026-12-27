// @vitest-environment jsdom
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
  openURL,
  pending,
  render,
  route,
  router,
  transition,
} from './native'

let session, tab, Layout, Settings, applyUpdate, fetchUpdate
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
vi.mock('expo-updates', () => updates)
vi.mock('../src/connection/provider', () => ({
  appVersion: '1.2.3',
  ConnectionProvider: Box,
  useConnection: () => ({
    session,
    leave,
    phase: { kind: session.kind === 'paired' ? 'connected' : 'idle' },
    lists: { hosts: [], trees: {} },
  }),
}))
vi.mock('../src/ui/app-lock', () => ({ appLock: { locked: false }, AppLockGate: Box, AppLockCard: Empty }))
vi.mock('../src/ui/push', () => ({ PushListener: () => <span>listener</span>, PushCard: Empty }))
vi.mock('../src/ui/error-boundary', () => ({ NativeRecovery: Box }))
vi.mock('../src/ui/awake', () => ({ AwakeCard: Empty }))
vi.mock('../src/ui/skin', () => ({ SkinCard: Empty }))
vi.mock('../src/ui/columns', () => ({
  WindowInsetsProvider: Box,
  ColumnsProvider: ({ value, children }) => <div data-columns={value}>{children}</div>,
  SidePane: Box,
  WorkPane: Box,
  usePlace: () => ({ tab }),
}))
vi.mock('../src/ui/rail', () => ({ Rail: () => <span>rail</span> }))
vi.mock('../app/(tabs)/index', () => ({ default: () => <input aria-label="home search" /> }))
vi.mock('../app/(tabs)/activity', () => ({ default: () => <span>activity list</span> }))
vi.mock('../app/(tabs)/dms', () => ({ default: () => <span>dm list</span> }))
vi.mock('../app/(tabs)/more', () => ({ default: Empty }))
const paired = { kind: 'paired', credentials: { deviceName: 'Test phone', origin: 'https://host.invalid' } }
beforeEach(async () => {
  vi.resetModules()
  session = paired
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
  [641, 'rail'],
  [899, 'rail'],
  [900, 'split'],
])('paired navigation at %i uses %s columns', async (width, mode) => {
  route.width = width
  await render(<Layout />)
  expect(columns()).toBe(mode)
  expect(routes()).toContain('(tabs)')
  expect(routes()).toContain('session/[host]/[id]')
  expect(routes()).not.toContain('connect')
  expect(routes()).not.toContain('pair')
  expect(document.querySelector('[data-route=answer]').dataset.presentation).toBe('modal')
  expect(content()).toContain('listener')
  expect(content().includes('rail')).toBe(mode !== 'one')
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
    leave.mockResolvedValueOnce(reachable)
    await render(<Settings />)
    expect(content()).toContain('host.invalid')
    expect(content()).not.toContain('https://')
    expect(content()).toContain('Test phone')
    expect(content()).toContain('1.2.3')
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
test('settings routes to administration, bots and logs and hides details once unpaired', async () => {
  await render(<Settings />)
  await click('admin.open')
  await click('bot.manage')
  await click('logs.open')
  expect(router.push.mock.calls).toEqual([['/admin'], ['/bots'], ['/logs']])
  session = { kind: 'unpaired' }
  await render(<Settings />)
  expect(content()).toBe('')
})
test('manual update check prevents duplicate requests and handles no update', async () => {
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
  expect(content()).toContain('pending update')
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
  updates.isEnabled = false
  await render(
    <>
      <Layout />
      <Settings />
    </>,
  )
  expect(findButton('update.check')).toBeUndefined()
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
  await render(<Layout />)
  expect(routes()).toContain('privacy')
  expect(routes()).not.toContain('tour')
  await render(<Settings />)
  openURL.mockResolvedValueOnce(undefined)
  await click('privacy.online')
  expect(openURL).toHaveBeenCalledWith('https://pitter.iknow.run/privacy#en')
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
  vi.stubGlobal('fetch', request)
  try {
    await render(<Settings />)
    await click('draft.title')
    expect(request).not.toHaveBeenCalled()
    await click('draft.personal')
    expect(content()).toContain('next command')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      'https://host.invalid/api/v1/templates',
      expect.objectContaining({ method: 'POST' }),
    )
  } finally {
    vi.unstubAllGlobals()
  }
})
