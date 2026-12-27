import { act, fireEvent, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { showSettings } from './mobile-settings-fixture.js'

// The collapsed font editor mounts all its pickers on every settings screen.
// Keep it in the full screen suite, but isolate these unrelated preference updates.
vi.mock('../src/settings/FontPanel.js', () => ({ FontPanel: () => null }))

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('mobile settings: theme', async () => {
  const { fake } = await showSettings()
  fireEvent.click(screen.getByRole('button', { name: 'Light' }))
  await flush()
  expect(fake.settingsCalls).toEqual([{ theme: 'light' }])
})

test('mobile settings: send shortcut and queued follow-ups', async () => {
  const { fake } = await showSettings()
  fireEvent.change(screen.getByLabelText('Send shortcut'), { target: { value: 'shift-enter' } })
  fireEvent.click(screen.getByLabelText('Queue follow-ups while working'))
  await flush()
  expect(fake.settingsCalls).toEqual([{ chatSendShortcut: 'shift-enter' }, { chatQueueFollowUps: false }])
})
