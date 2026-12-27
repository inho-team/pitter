import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { sendAdmin } from '../src/admin/unlock.js'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { RemoteDialog } from '../src/chrome/RemoteDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { PhoneFitBanner } from '../src/terminal/PhoneFitBanner.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('remote dialog shows qr and revokes device', async () => {
  const fake = fakeClient()
  fake.remote.status = {
    enabled: true,
    url: 'https://mac.ts.net:47843',
    tailscale: 'ok',
    keepPhoneSize: false,
    restoreMinutes: 5,
  }
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByText('https://mac.ts.net:47843')).toBeTruthy()
  expect(screen.getByText('iPhone')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Add phone' }))
  await flush()
  await flush()
  expect(screen.getByRole('img', { name: 'QR code' })).toBeTruthy()
  expect(screen.getByText('ABCD2345')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove iPhone' }))
  await flush()
  expect(fake.remoteCalls).toContain('revoke:d1')
  expect(screen.queryByText('iPhone')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Keep phone size' }))
  await flush()
  expect(fake.remoteCalls).toContain('patch:{"keepPhoneSize":true}')
})

test('desktop pane shows restore when phone-fit', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  render(
    <I18nProvider lang="en">
      <PhoneFitBanner store={store} hostId="h1" terminalId="term-1" />
    </I18nProvider>,
  )
  expect(screen.queryByText(/Phone size/)).toBeNull()
  act(() =>
    fake.emit({ v: 1, type: 'terminal.fit', hostId: 'h1', terminalId: 'term-1', mode: 'phone', cols: 40, rows: 20 }),
  )
  expect(screen.getByText('Phone size 40×20')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
  expect(fake.sent.at(-1)).toEqual({ v: 1, type: 'terminal.restore', hostId: 'h1', terminalId: 'term-1' })
})

test('접속 끊김 확인이나 잠금을 취소하면 오류를 남기지 않는다', async () => {
  const fake = fakeClient()
  const { gate } = fake.client.unlock
  const refuse = (code: 'locked' | 'would_disconnect') => () =>
    sendAdmin<never>(gate, async () => Promise.reject(new ApiFailure({ code, message: '끊긴다' })))
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  for (const reason of ['locked', 'would_disconnect'] as const) {
    fake.client.remote.patch = refuse(reason)
    const name = 'Keep phone size'
    fireEvent.click(screen.getByRole('checkbox', { name }))
    await flush()
    act(() => gate.answer(false))
    await flush()
    expect(screen.queryByText('끊긴다')).toBeNull()
  }
})

test('기본 주소로 코드를 요청하고 등록 기기가 추가되면 QR을 숨긴다', async () => {
  const fake = fakeClient()
  fake.remote.status = { ...fake.remote.status, enabled: true, url: 'https://mac.ts.net' }
  const issue = vi.spyOn(fake.client.remote, 'code')
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Add phone' }))
  await flush()
  expect(issue).toHaveBeenCalledWith()
  expect(screen.getByText('ABCD2345')).toBeTruthy()
  fake.remote.devices = [...fake.remote.devices, { id: 'd2', name: 'Pixel', createdAt: Date.now() }]
  fireEvent.click(screen.getByRole('button', { name: 'Refresh paired devices' }))
  await flush()
  expect(screen.getByText('Pixel')).toBeTruthy()
  expect(screen.queryByText('ABCD2345')).toBeNull()
})

test('only the local window can create a computer invitation or connect to another computer', async () => {
  const fake = fakeClient()
  fake.remote.status = {
    enabled: true,
    url: 'https://mac.office.ts.net:47843',
    tailscale: 'ok',
    keepPhoneSize: false,
    restoreMinutes: 5,
  }
  const invite = { id: 'desk', address: fake.remote.status.url!, code: 'ABCD2345' }
  const join = vi.fn(async () => ({ peers: [{ id: 'desk', name: 'Office PC' }], conflicts: [] }))
  const remove = vi.fn(async () => ({ peers: [], conflicts: [] }))
  const group = vi.fn(async (enabled: boolean) => ({
    peers: [{ id: 'desk', name: 'Office PC' }],
    conflicts: [],
    ...(enabled ? { setupUntil: Date.now() + 300000 } : {}),
  }))
  fake.client.remote.peers = {
    group,
    status: async () => ({ peers: [], conflicts: [] }),
    invite: async () => ({ invite, expiresAt: Date.now() + 10000 }),
    join,
    remove,
  }
  const panel = (local: boolean) => (
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local={local} onClose={() => {}} />
    </I18nProvider>
  )
  const view = render(panel(false))
  await flush()
  expect(screen.queryByText('Computer sync')).toBeNull()
  view.unmount()
  render(panel(true))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Create invitation' }))
  expect(await screen.findByRole('img', { name: 'Computer invitation QR code' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Paste invitation'), { target: { value: JSON.stringify(invite) } })
  fireEvent.click(screen.getByText('Connect and sync'))
  await flush()
  expect(join).toHaveBeenCalledWith(invite)
  expect(screen.getByText('Office PC')).toBeTruthy()
  expect(group).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Allow group setup for 5 minutes'))
  await flush()
  expect(group).toHaveBeenCalledWith(true)
  fireEvent.click(screen.getByText('Stop group setup'))
  await flush()
  expect(group).toHaveBeenLastCalledWith(false)
  fireEvent.click(screen.getByText('Disconnect'))
  await flush()
  expect(remove).toHaveBeenCalledWith('desk')
  expect(screen.queryByText('Office PC')).toBeNull()
})

test('phone pairing requires a Tailscale address even when access is enabled', async () => {
  const fake = fakeClient()
  fake.remote.status = { enabled: true, tailscale: 'missing', keepPhoneSize: false, restoreMinutes: 5 }
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByRole('button', { name: 'Add phone' }).hasAttribute('disabled')).toBe(true)
})
