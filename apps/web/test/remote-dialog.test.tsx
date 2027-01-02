import { pick } from './fields.js'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { sendAdmin } from '../src/admin/unlock.js'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { RemoteDialog } from '../src/chrome/RemoteDialog.js'
import { RemotePanel } from '../src/chrome/RemotePanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { PhoneFitBanner } from '../src/terminal/PhoneFitBanner.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('remote dialog shows qr and revokes device', async () => {
  const fake = fakeClient()
  const restrict = vi.fn(async () => {})
  fake.client.remote.restrict = restrict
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
  const toggle = screen.getByRole('checkbox', {
    name: 'Require admin unlock to send, edit, run or control from iPhone',
  })
  fireEvent.click(toggle)
  await flush()
  expect(restrict).toHaveBeenCalledWith('d1', true)
  expect((toggle as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Add phone' }))
  await flush()
  await flush()
  expect(screen.getByRole('img', { name: 'QR code' })).toBeTruthy()
  expect(screen.getByText('ABCD2345')).toBeTruthy()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const remove = screen.getByRole('button', { name: 'Remove iPhone' })
  fireEvent.click(remove)
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/iPhone.*QR/))
  expect(fake.remoteCalls).not.toContain('revoke:d1')
  fireEvent.click(remove)
  expect(remove.hasAttribute('disabled')).toBe(true)
  confirm.mockRestore()
  await flush()
  expect(fake.remoteCalls).toContain('revoke:d1')
  expect(screen.queryByText('iPhone')).toBeNull()
  // The dialog only connects a phone. Everything else is on the settings page.
  expect(screen.queryByRole('checkbox', { name: 'Keep phone size' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Practice phone approval' })).toBeNull()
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

test('Cloudflare 칸: 값을 저장하고, 토큰은 다시 보이지 않으며, 켜면 폰 추가가 된다', async () => {
  const fake = fakeClient()
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect((screen.getByRole('button', { name: 'Add phone' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByText('Cloudflare'))
  expect(screen.getByText(/http:\/\/localhost:47802/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Public hostname'), { target: { value: 'krill.example.com' } })
  fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'myteam' } })
  fireEvent.change(screen.getByLabelText('AUD tag'), { target: { value: 'f'.repeat(64) } })
  fireEvent.change(screen.getByLabelText('Tunnel token'), { target: { value: 'eyJhIjoiMTIzNDU2Nzg5MCJ9' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await flush()
  expect(fake.remoteCalls).toContain(
    `cf:${JSON.stringify({ hostname: 'krill.example.com', team: 'myteam', aud: 'f'.repeat(64), token: 'eyJhIjoiMTIzNDU2Nzg5MCJ9' })}`,
  )
  const token = screen.getByLabelText('Tunnel token') as HTMLInputElement
  expect(token.value).toBe('')
  expect(token.placeholder).toBe('Saved')
  expect(token.type).toBe('password')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Allow phones over Cloudflare' }))
  await flush()
  expect(fake.remoteCalls).toContain('cf:{"enabled":true}')
  expect(screen.getByText('Tunnel connected')).toBeTruthy()
  expect(screen.getByText('https://krill.example.com')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Add phone' }) as HTMLButtonElement).disabled).toBe(false)
})

test('Cloudflare 켜기 실패는 서버 문구를 보인다', async () => {
  const fake = fakeClient()
  fake.remote.cloudflareFail = 'Put in the hostname, team name, AUD tag and tunnel token first.'
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByText('Cloudflare'))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Allow phones over Cloudflare' }))
  await flush()
  expect(screen.getByText(fake.remote.cloudflareFail)).toBeTruthy()
})

test('저장하지 않은 입력도 켜기에 함께 보낸다', async () => {
  const fake = fakeClient()
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByText('Cloudflare'))
  fireEvent.change(screen.getByLabelText('Public hostname'), { target: { value: 'krill.example.com' } })
  fireEvent.change(screen.getByLabelText('Tunnel token'), { target: { value: 'eyJhIjoiMTIzNDU2Nzg5MCJ9' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Allow phones over Cloudflare' }))
  await flush()
  expect(fake.remoteCalls).toContain(
    `cf:${JSON.stringify({ hostname: 'krill.example.com', token: 'eyJhIjoiMTIzNDU2Nzg5MCJ9', enabled: true })}`,
  )
})

test('연결 중이면 상태를 다시 읽어 연결됨으로 바꾼다', async () => {
  const fake = fakeClient()
  fake.remote.cloudflare = {
    enabled: true,
    hostname: 'krill.example.com',
    tokenSet: true,
    state: 'starting',
    port: 47802,
  }
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} cloudflarePollMs={20} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByText('Connecting the tunnel…')).toBeTruthy()
  fake.remote.cloudflare = { ...fake.remote.cloudflare, state: 'ok', url: 'https://krill.example.com' }
  await act(() => new Promise((r) => setTimeout(r, 80)))
  expect(screen.getByText('Tunnel connected')).toBeTruthy()
})

test('Cloudflare 상태를 못 읽어도 Tailscale 칸과 기기 목록은 보인다', async () => {
  const fake = fakeClient()
  fake.remote.status = {
    enabled: true,
    url: 'https://mac.ts.net:47843',
    tailscale: 'ok',
    keepPhoneSize: false,
    restoreMinutes: 5,
  }
  fake.client.remote.cloudflare = async () => {
    throw new Error('cloudflare down')
  }
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByText('https://mac.ts.net:47843')).toBeTruthy()
  expect(screen.getByText('iPhone')).toBeTruthy()
  expect(screen.getByText('cloudflare down')).toBeTruthy()
})

test('접속 끊김 확인이나 잠금을 취소하면 오류를 남기지 않는다', async () => {
  const fake = fakeClient()
  const { gate } = fake.client.unlock
  const refuse = (code: 'locked' | 'would_disconnect') => () =>
    sendAdmin<never>(gate, async () => Promise.reject(new ApiFailure({ code, message: '끊긴다' })))
  fake.client.remote.patch = refuse('would_disconnect')
  fake.client.remote.patchCloudflare = refuse('locked')
  render(
    <I18nProvider lang="en">
      <RemotePanel client={fake.client} local compact />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByText('Cloudflare'))
  for (const name of ['Keep phone size', 'Allow phones over Cloudflare']) {
    fireEvent.click(screen.getByRole('checkbox', { name }))
    await flush()
    act(() => gate.answer(false))
    await flush()
    expect(screen.queryByText('끊긴다')).toBeNull()
  }
})

test('Cloudflare가 연결되는 사이 잠기면, 풀고 상태를 다시 볼 수 있다', async () => {
  const fake = fakeClient()
  const starting = { enabled: true, tokenSet: true, state: 'starting', port: 47802 } as const
  fake.remote.cloudflare = starting
  let locked = true
  fake.client.remote.cloudflare = async (o) => {
    if (o?.quiet && locked) throw new ApiFailure({ code: 'locked', message: '' })
    return fake.remote.cloudflare
  }
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} cloudflarePollMs={20} />
    </I18nProvider>,
  )
  await flush()
  await act(() => new Promise((r) => setTimeout(r, 80)))
  fake.remote.cloudflare = { ...starting, state: 'ok' }
  locked = false
  fireEvent.click(screen.getByRole('button', { name: 'Unlock to check again' }))
  await flush()
  expect(screen.getByText('Tunnel connected')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Unlock to check again' })).toBeNull()
})

test('두 연결 주소 중 선택한 경로를 요청하고 등록 기기가 추가되면 QR을 숨긴다', async () => {
  const fake = fakeClient()
  fake.remote.status = { ...fake.remote.status, enabled: true, url: 'https://mac.ts.net' }
  fake.remote.cloudflare = { enabled: true, state: 'ok', tokenSet: true, url: 'https://phone.example.com' }
  const issue = vi.spyOn(fake.client.remote, 'code')
  render(
    <I18nProvider lang="en">
      <RemoteDialog client={fake.client} local onClose={() => {}} />
    </I18nProvider>,
  )
  await flush()
  pick('QR code address', 'Cloudflare')
  fireEvent.click(screen.getByRole('button', { name: 'Add phone' }))
  await flush()
  expect(issue).toHaveBeenCalledWith('cloudflare')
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
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(screen.getByText('Disconnect'))
  expect(confirm).toHaveBeenCalledWith('Stop syncing with “Office PC”?')
  expect(remove).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Disconnect'))
  confirm.mockRestore()
  await flush()
  expect(remove).toHaveBeenCalledWith('desk')
  expect(screen.queryByText('Office PC')).toBeNull()
})

test('practice approval is available after pairing and can be retried after a connection failure', async () => {
  const fake = fakeClient()
  const practice = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true })
  fake.client.remote.practice = practice
  render(
    <I18nProvider lang="en">
      <RemotePanel client={fake.client} local settingsPage />
    </I18nProvider>,
  )
  const button = await screen.findByRole('button', { name: 'Practice phone approval' })
  expect(screen.getByText('No real task runs.')).toBeTruthy()
  fireEvent.click(button)
  expect(await screen.findByText('Check your connection or answer the pending request, then try again.')).toBeTruthy()
  fireEvent.click(button)
  expect(await screen.findByText('Open Pitter on your phone and choose either answer.')).toBeTruthy()
  expect(practice).toHaveBeenLastCalledWith('en')
})
