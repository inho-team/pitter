// @vitest-environment jsdom
import React, { act } from 'react'
import { expect, test, vi } from 'vitest'
import { alert, button, click, pending, render, route } from './native'

const address = 'https://studio.invalid'
const removeComputer = vi.fn()
const request = vi.fn()
const credentials = { origin: 'https://primary.invalid', deviceName: 'Phone' }
vi.mock('../src/connection/api', () => ({ call: (...args) => request(...args), RequestFailed: Error }))
vi.mock('../src/ui/knowledge-parts', () => ({ PinForm: () => null }))
vi.mock('../src/connection/provider', () => ({
  appVersion: 'test',
  useConnection: () => ({
    session: { kind: 'paired', credentials },
    live: { hosts: [{ id: 'host', isLocal: true, state: 'connected' }] },
    lists: {},
    alternates: [address],
    removeComputer,
  }),
}))
vi.mock('../src/ui/bug-report', () => ({ BugReport: () => null }))
vi.mock('../src/ui/error-boundary', () => ({ log: [] }))
vi.mock('../src/ui/app-lock', async () => ({
  AppLockCard: () => null,
  CoveredModal: (await import('react-native')).Modal,
}))
vi.mock('../src/ui/usage', () => ({ UsageCards: () => null }))
vi.mock('../src/ui/privacy-link', () => ({ PrivacyLink: () => null }))
vi.mock('../src/ui/push', () => ({ PushCard: () => null }))
vi.mock('../src/ui/haptics-card', () => ({ HapticsCard: () => null }))
vi.mock('../src/ui/home-worktrees-card', () => ({ HomeWorktreesCard: () => null }))
vi.mock('../src/ui/skin', () => ({ SkinCard: () => null }))
vi.mock('../src/ui/update', () => ({ UpdateCheck: () => null, UpdateFact: () => null }))

test('alternate computer removal asks for its address and waits for destructive confirmation', async () => {
  const { default: Settings } = await import('../app/settings')
  route.params = { page: 'connection' }
  const response = pending()
  removeComputer.mockReturnValue(response.promise)
  await render(<Settings />)
  await click('settings.removeServer')
  // Android cannot draw a red button in its own dialog, so a sheet asks.
  const sheet = () => document.querySelector('section')
  expect(alert).not.toHaveBeenCalled()
  expect(sheet().textContent).toContain(address)
  await click('settings.cancel', sheet())
  expect(removeComputer).not.toHaveBeenCalled()
  await click('settings.removeServer')
  await click('settings.removeServer', sheet())
  expect(button('settings.removeServer').disabled).toBe(true)
  expect(removeComputer).toHaveBeenCalledExactlyOnceWith(address)
  await act(async () => response.resolve(true))
  expect(button('settings.removeServer').disabled).toBe(false)
})
