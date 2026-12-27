// @vitest-environment jsdom
import React, { act } from 'react'
import { test, vi, expect, beforeEach } from 'vitest'
import { render, click, button, content, findButton, transition, advance, pending } from './native'
import { AWAY_MS } from '../src/state/app-lock'

const auth = vi.fn()
const enrolled = vi.fn()
const save = vi.fn()
const cover = vi.fn()
const native = vi.fn(() => ({ setCovered: cover }))
let damaged = false
vi.mock('expo', () => ({ requireOptionalNativeModule: native }))
vi.mock('expo-local-authentication', () => ({
  authenticateAsync: auth,
  getEnrolledLevelAsync: enrolled,
  SecurityLevel: { NONE: 0 },
}))
vi.mock('../src/state/device-prefs', () => ({
  lockSettings: () => ({ enabled: true, damaged }),
  saveAppLock: save,
}))

let AppLockGate, AppLockCard, CoveredModal, LockedDoor, appLock
beforeEach(async () => {
  // Recreate the module's cold-start snapshot and bind its clock to this test's timers.
  vi.resetModules()
  damaged = false
  auth.mockReset().mockResolvedValue({ success: true })
  enrolled.mockResolvedValue(1)
  save.mockReset()
  ;({ AppLockGate, AppLockCard, CoveredModal, LockedDoor, appLock } = await import('../src/ui/app-lock'))
})

function PrivateScreen({ visible = true }) {
  return (
    <AppLockGate>
      <span id="private">account</span>
      <CoveredModal visible={visible} animationType="fade">
        private dialog
      </CoveredModal>
    </AppLockGate>
  )
}
function expectPrivacy(hidden) {
  const parent = document.querySelector('#private').parentElement
  expect(parent.getAttribute('aria-hidden')).toBe(String(hidden))
  expect(parent.dataset.importance).toBe(hidden ? 'no-hide-descendants' : 'auto')
  expect(content().includes('lock.locked')).toBe(hidden)
}
test('the first prompt hides both accessibility descendants and floating dialogs until it succeeds', async () => {
  const result = pending()
  auth.mockReturnValueOnce(result.promise)
  await render(<PrivateScreen />)
  expect(native).toHaveBeenCalledWith('RecentsCover')
  expect(cover).toHaveBeenCalledWith(true)
  expect(auth).toHaveBeenCalledExactlyOnceWith({ promptMessage: 'lock.prompt', cancelLabel: 'lock.cancel' })
  expect(appLock.locked()).toBe(true)
  expectPrivacy(true)
  expect(document.querySelector('section').hidden).toBe(true)
  expect(document.querySelector('section').dataset.animation).toBe('none')
  expect(content()).not.toContain('private dialog')
  await act(async () => result.resolve({ success: true }))
  expect(appLock.locked()).toBe(false)
  expectPrivacy(false)
  expect(content()).toContain('account')
  expect(content()).toContain('private dialog')
  expect(document.querySelector('section').dataset.animation).toBe('fade')
  expect(findButton('lock.open')).toBeUndefined()
})
test('canceling leaves the cover in place and only a manual retry prompts again', async () => {
  auth.mockResolvedValueOnce({ success: false })
  await render(<PrivateScreen />)
  await render(<PrivateScreen />)
  expectPrivacy(true)
  expect(content()).toContain('lock.lockedBody')
  expect(auth).toHaveBeenCalledTimes(1)
  await click('lock.open')
  expect(auth).toHaveBeenCalledTimes(2)
  expectPrivacy(false)
  expect(appLock.locked()).toBe(false)
})
test('damaged preferences require reading the warning and explicitly unlocking', async () => {
  vi.resetModules()
  damaged = true
  const lock = await import('../src/ui/app-lock')
  await render(<lock.AppLockGate>secret</lock.AppLockGate>)
  expect(content()).toContain('lock.damaged')
  expect(auth).not.toHaveBeenCalled()
  auth.mockResolvedValueOnce({ success: false })
  await click('lock.open')
  expect(content()).toContain('lock.damaged')
  expect(lock.appLock.locked()).toBe(true)
  await click('lock.open')
  expect(lock.appLock.locked()).toBe(false)
  expect(content()).not.toContain('lock.damaged')
})
test.each([AWAY_MS - 1, AWAY_MS])('background privacy precedes the lock deadline at %i ms', async (ms) => {
  await render(<PrivateScreen />)
  expectPrivacy(false)
  await transition('background')
  expectPrivacy(true)
  expect(appLock.locked()).toBe(false)
  expect(findButton('lock.open')).toBeUndefined()
  expect(document.querySelector('section').hidden).toBe(true)
  await advance(ms)
  auth.mockResolvedValueOnce({ success: false })
  await transition('active')
  const expired = ms === AWAY_MS
  expect(appLock.locked()).toBe(expired)
  expectPrivacy(expired)
  expect(auth).toHaveBeenCalledTimes(expired ? 2 : 1)
  expect(document.querySelector('section').hidden).toBe(expired)
})
test('a dialog closed by its owner while covered stays closed on return', async () => {
  await render(<PrivateScreen />)
  await transition('inactive')
  expectPrivacy(true)
  await render(<PrivateScreen visible={false} />)
  await transition('active')
  expectPrivacy(false)
  expect(document.querySelector('section').hidden).toBe(true)
  expect(auth).toHaveBeenCalledTimes(1)
})
test('with locking disabled neither starting nor returning asks for credentials', async () => {
  appLock.enable(false)
  await render(<PrivateScreen />)
  await transition('background')
  expectPrivacy(false)
  await advance(AWAY_MS)
  await transition('active')
  expect(auth).not.toHaveBeenCalled()
})
test('a phone without a secure screen lock cannot enable the app lock', async () => {
  appLock.enable(false)
  enrolled.mockResolvedValueOnce(0)
  await render(<AppLockCard />)
  await click('lock.title')
  expect(content()).toContain('lock.none')
  expect(auth).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(appLock.enabled()).toBe(false)
})
test('each settings change needs confirmation before updating storage and recents', async () => {
  appLock.enable(false)
  cover.mockClear()
  auth.mockResolvedValueOnce({ success: false })
  await render(<AppLockCard />)
  await click('lock.title')
  expect(save).not.toHaveBeenCalled()
  expect(cover).not.toHaveBeenCalled()
  expect(appLock.enabled()).toBe(false)
  await click('lock.title')
  expect(save).toHaveBeenCalledExactlyOnceWith(true)
  expect(cover).toHaveBeenCalledExactlyOnceWith(true)
  expect(appLock.enabled()).toBe(true)
  expect(appLock.locked()).toBe(false)
  expect(button('lock.title').getAttribute('aria-pressed')).toBe('true')
  await click('lock.title')
  expect(auth.mock.calls.map(([p]) => p.promptMessage)).toEqual(['lock.promptOn', 'lock.promptOn', 'lock.promptOff'])
  expect(enrolled).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenLastCalledWith(false)
  expect(cover).toHaveBeenLastCalledWith(false)
  expect(appLock.enabled()).toBe(false)
})
test('a failed write never turns off recents protection or the runtime lock', async () => {
  save.mockImplementationOnce(() => {
    throw new Error('disk full')
  })
  await render(<AppLockCard />)
  await click('lock.title')
  expect(content()).toContain('lock.saveFailed')
  expect(appLock.enabled()).toBe(true)
  expect(cover).not.toHaveBeenCalledWith(false)
  expect(button('lock.title').disabled).toBe(false)
  await click('lock.title')
  expect(appLock.enabled()).toBe(false)
  expect(content()).not.toContain('lock.saveFailed')
})
test('an admin screen needs a separate successful check on every entry', async () => {
  appLock.open()
  auth.mockResolvedValueOnce({ success: false })
  const screen = <LockedDoor title="Admin">admin controls</LockedDoor>
  await render(screen)
  expect(auth).toHaveBeenCalledExactlyOnceWith({ promptMessage: 'lock.promptAdmin', cancelLabel: 'lock.cancel' })
  expect(content()).toContain('lock.adminBody')
  expect(content()).not.toContain('admin controls')
  await click('lock.open')
  expect(content()).toBe('admin controls')
  await render(null)
  await render(screen)
  expect(auth).toHaveBeenCalledTimes(3)
})
test('the admin screen is immediately available if app lock is off', async () => {
  appLock.enable(false)
  await render(<LockedDoor title="Admin">controls</LockedDoor>)
  expect(content()).toBe('controls')
  expect(auth).not.toHaveBeenCalled()
})

test('an approval from a notification always requires a configured screen lock and fresh verification', async () => {
  const { unlockReply } = await import('../src/ui/app-lock')
  enrolled.mockResolvedValueOnce(0)
  expect(await unlockReply()).toBe(false)
  expect(auth).not.toHaveBeenCalled()
  auth.mockResolvedValueOnce({ success: false })
  expect(await unlockReply()).toBe(false)
  expect(await unlockReply()).toBe(true)
  expect(auth).toHaveBeenCalledTimes(2)
})

test('approval details require a device lock and authentication even with the optional app lock off', async () => {
  appLock.enable(false)
  enrolled.mockResolvedValueOnce(0)
  await render(
    <LockedDoor title="Review" approval>
      private command
    </LockedDoor>,
  )
  expect(content()).not.toContain('private command')
  expect(auth).not.toHaveBeenCalled()
  auth.mockResolvedValueOnce({ success: false })
  await click('lock.open')
  expect(content()).not.toContain('private command')
  await click('lock.open')
  expect(content()).toContain('private command')
})
