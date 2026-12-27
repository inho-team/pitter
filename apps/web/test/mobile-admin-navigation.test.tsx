import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { connectedHost, fakeClient } from './fake-client.js'

afterEach(() => sessionStorage.clear())
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const press = async (name: string | RegExp) => {
  fireEvent.click(await screen.findByRole('button', { name }))
  await flush()
}
const hosts = [connectedHost({ id: 'mini', name: 'Mac mini', isLocal: false })]

test(
  'opens device management and phone access from settings, and back returns to settings',
  { timeout: 15_000 },
  async () => {
    const fake = fakeClient({ hosts })
    const store = createPitterStore(fake.client)
    render(
      <I18nProvider lang="ko">
        <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
          <MobileApp store={store} who={{ kind: 'device' }} lang="ko" onLang={() => {}} renderTab={() => null} />
        </SettingsProvider>
      </I18nProvider>,
    )
    await flush()
    await press('설정')
    await act(async () => vi.dynamicImportSettled())
    for (const name of ['기기 관리', '폰 접속']) {
      await press(name)
      expect(screen.getByRole('heading', { name })).toBeTruthy()
      await press('뒤로')
      expect(screen.getByRole('heading', { name: '설정' })).toBeTruthy()
    }
  },
)
