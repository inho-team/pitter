// @vitest-environment jsdom
import React, { act } from 'react'
import { expect, test, vi } from 'vitest'
import { alert, button, click, pending, render } from './native'

const address = 'https://studio.invalid'
const removeComputer = vi.fn()
vi.mock('../src/connection/provider', () => ({
  appVersion: 'test',
  useConnection: () => ({
    session: { kind: 'paired', credentials: { origin: 'https://primary.invalid', deviceName: 'Phone' } },
    lists: {},
    alternates: [address],
    removeComputer,
  }),
}))
vi.mock('../src/ui/bug-report', () => ({ BugReport: () => null }))
vi.mock('../src/ui/error-boundary', () => ({ log: [] }))
vi.mock('../src/ui/templates', () => ({ TemplateCard: () => null }))
vi.mock('../src/ui/app-lock', () => ({ AppLockCard: () => null }))
vi.mock('../src/ui/usage', () => ({ UsageCards: () => null }))
vi.mock('../src/ui/awake', () => ({ AwakeCard: () => null }))
vi.mock('../src/ui/privacy-link', () => ({ PrivacyLink: () => null }))
vi.mock('../src/ui/push', () => ({ PushCard: () => null }))
vi.mock('../src/ui/haptics-card', () => ({ HapticsCard: () => null }))
vi.mock('../src/ui/home-worktrees-card', () => ({ HomeWorktreesCard: () => null }))
vi.mock('../src/ui/skin', () => ({ SkinCard: () => null }))
vi.mock('../src/ui/update', () => ({ UpdateCheck: () => null, UpdateFact: () => null }))

test('alternate computer removal asks for its address and waits for destructive confirmation', async () => {
  const { default: Settings } = await import('../app/settings')
  const response = pending()
  removeComputer.mockReturnValue(response.promise)
  await render(<Settings />)
  await click('settings.removeServer')
  const [, message, actions] = alert.mock.calls[0]
  expect(message).toContain(address)
  expect(actions[0].style).toBe('cancel')
  actions[0].onPress?.()
  expect(removeComputer).not.toHaveBeenCalled()
  await click('settings.removeServer')
  const confirm = alert.mock.calls[1][2][1]
  expect(confirm.style).toBe('destructive')
  await act(async () => confirm.onPress())
  expect(button('settings.removeServer').disabled).toBe(true)
  expect(removeComputer).toHaveBeenCalledExactlyOnceWith(address)
  await act(async () => response.resolve(true))
  expect(button('settings.removeServer').disabled).toBe(false)
})
