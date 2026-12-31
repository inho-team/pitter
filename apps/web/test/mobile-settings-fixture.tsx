import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsScreen } from '../src/mobile/SettingsScreen.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { connectedHost, fakeClient } from './fake-client.js'

export async function showSettings() {
  const hosts = [
    connectedHost({ id: 'h1', name: 'MacBook' }),
    connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false }),
  ]
  const fake = fakeClient({ hosts })
  fake.usage.h1 = {
    hostId: 'h1',
    engines: [{ engine: 'claude', status: 'ok', plan: 'max_5x', windows: [{ kind: 'session', usedPercent: 62 }] }],
  }
  fake.usage.h2 = {
    hostId: 'h2',
    engines: [{ engine: 'codex', status: 'error', windows: [], error: 'GET usage failed: 401 Unauthorized' }],
  }
  const onBack = vi.fn()
  const onLang = vi.fn()
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <SettingsScreen hosts={hosts} lang="en" onLang={onLang} onBack={onBack} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  return { fake, onLang, onBack }
}
