import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { AdminScreen } from '../src/mobile/AdminScreen.js'
import { connectedHost, fakeClient } from './fake-client.js'

afterEach(() => sessionStorage.clear())
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const press = async (name: string | RegExp) => {
  fireEvent.click(await screen.findByRole('button', { name }))
  await flush()
}
const hosts = [connectedHost({ id: 'mini', name: 'Mac mini', isLocal: false })]

test('remote access can be managed on the phone but only the local window can invite computers', async () => {
  const fake = fakeClient({ hosts })
  fake.client.unlock.gate.save('t')
  const store = createPitterStore(fake.client)
  const show = (kind: 'hosts' | 'remote', local = false) =>
    render(
      <I18nProvider lang="ko">
        <AdminScreen store={store} hosts={hosts} kind={kind} local={local} onBack={() => {}} />
      </I18nProvider>,
    )
  const ui = show('hosts')
  expect(screen.getByText('Mac mini')).toBeTruthy()
  await flush()
  // Only one way to add a computer is left, so + opens it without a menu.
  expect(screen.queryByRole('button', { name: '기기 추가' })).toBeNull()
  expect(screen.getByRole('button', { name: '코드로 컴퓨터 추가' })).toBeTruthy()
  ui.unmount()
  const desktop = show('hosts', true)
  await press('기기 추가')
  fireEvent.click(screen.getByRole('menuitem', { name: '원격 컴퓨터 연결' }))
  expect(screen.getByRole('dialog', { name: '기기 추가' })).toBeTruthy()
  desktop.unmount()
  const phones = show('remote')
  await flush()
  expect(screen.getByText('iPhone')).toBeTruthy()
  // The section for setting the PIN is only in the Mac window.
  expect(screen.queryByText('원격 관리 PIN', { exact: false })).toBeNull()
  phones.unmount()
  show('remote', true)
  await flush()
  expect(screen.getByText('원격 관리 PIN', { exact: false })).toBeTruthy()
})
