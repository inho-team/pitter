import { act, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS } from '@pitter/protocol'
import { test, expect } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { Notifications } from '../src/settings/GeneralSettings.js'
import { fakeClient } from './fake-client.js'

test('notification settings patch just the selected field and hide unsupported controls on old servers', async () => {
  const fake = fakeClient()
  const show = () =>
    render(
      <I18nProvider lang="en">
        <SettingsProvider client={fake.client} hosts={[]} notify={() => {}}>
          <Notifications />
        </SettingsProvider>
      </I18nProvider>,
    )
  const page = show()
  expect((await screen.findByRole<HTMLInputElement>('radio', { name: 'Summary (default)' })).checked).toBe(true)
  fireEvent.click(screen.getByRole('radio', { name: 'Minimal' }))
  expect(fake.settingsCalls).toEqual([{ notify: { level: 'minimal' } }])
  await act(async () => {})
  page.unmount()
  const legacy = structuredClone(DEFAULT_SETTINGS)
  Reflect.deleteProperty(legacy.notify, 'level')
  Reflect.deleteProperty(legacy.notify, 'failed')
  fake.settings = legacy
  show()
  await act(async () => {})
  expect(screen.queryAllByRole('radio')).toHaveLength(0)
  expect(screen.queryByText('Workflow failed')).toBeNull()
})
