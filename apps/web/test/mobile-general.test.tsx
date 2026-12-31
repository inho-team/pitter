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
  const search = screen.getByRole('searchbox', { name: 'Search settings' })
  fireEvent.change(search, { target: { value: 'language' } })
  expect(screen.queryByRole('button', { name: 'Fonts' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'General' }))
  expect(screen.getByText('Language')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(onBack).not.toHaveBeenCalled()
  expect(screen.getByDisplayValue('language')).toBeTruthy()
})

test('usage errors give a recovery step without showing the service response', async () => {
  await showSettings()
  fireEvent.click(screen.getByRole('button', { name: 'Connected AI' }))
  fireEvent.click(screen.getByText('Mac mini'))
  expect(screen.getByText('Sign in again to check usage.')).toBeTruthy()
  expect(screen.queryByText(/401|Unauthorized/)).toBeNull()
  expect(screen.queryByText(/Ready 0|Near limit 0|Exhausted 0/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Refresh usage' })).toBeTruthy()
})
