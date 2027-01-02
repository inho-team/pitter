import { act, fireEvent, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { showSettings } from './mobile-settings-fixture.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('mobile settings: theme', async () => {
  const { fake } = await showSettings()
  fireEvent.click(screen.getByRole('button', { name: 'General' }))
  fireEvent.click(screen.getByRole('button', { name: 'Light' }))
  await flush()
  expect(fake.settingsCalls).toEqual([{ theme: 'light' }])
})

test('mobile settings: send shortcut and queued follow-ups', async () => {
  const { fake } = await showSettings()
  fireEvent.click(screen.getByRole('button', { name: 'General' }))
  fireEvent.change(screen.getByLabelText('Send shortcut'), { target: { value: 'shift-enter' } })
  fireEvent.click(screen.getByText('Queue follow-ups while working'))
  await flush()
  expect(fake.settingsCalls).toEqual([{ chatSendShortcut: 'shift-enter' }, { chatQueueFollowUps: false }])
})

test('settings search opens one page and preserves the query on return', async () => {
  const { onBack } = await showSettings()
  expect(screen.queryByText('MacBook')).toBeNull()
  const row = screen.getByRole('button', { name: 'General' })
  const hint = document.getElementById(row.getAttribute('aria-describedby') ?? '')
  expect(hint?.textContent).toBe('Theme, language and send key')
  const search = screen.getByRole('searchbox', { name: 'Search settings' })
  fireEvent.change(search, { target: { value: 'language' } })
  expect(screen.queryByRole('button', { name: 'Notifications' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'General' }))
  expect(screen.getByText('Language')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(onBack).not.toHaveBeenCalled()
  expect(screen.getByDisplayValue('language')).toBeTruthy()
})

test('desktop editors are not exposed by phone search', async () => {
  await showSettings()
  const search = screen.getByRole('searchbox')
  for (const value of ['terminal', 'Lead bot', 'Editor', 'Connected AI']) {
    fireEvent.change(search, { target: { value } })
    expect(document.querySelector('.phone-links')).toBeNull()
    expect(screen.getByRole('status')).toBeTruthy()
  }
})

test.each(['Do not disturb', 'Lock screen previews', 'PR checks failed', 'Alert at 80% of limit'])(
  'phone search finds the notification setting %s',
  async (label) => {
    await showSettings()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: label } })
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }))
    expect(screen.getAllByText(label).length).toBeGreaterThan(0)
  },
)
