import { type HostSummary, type LaunchState } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsDialog } from '../src/settings/SettingsDialog.js'
import { connectedHost, fakeClient } from './fake-client.js'

const ready: LaunchState = {
  canChoose: true,
  defaultAgent: 'a',
  agents: [{ id: 'a', name: 'Available agent', enabled: true, model: null, effort: null }],
}
const remote = connectedHost({ isLocal: false, name: 'Office' })
function guide() {
  const { client } = fakeClient()
  const open = vi.fn()
  const close = vi.fn()
  const section = vi.fn()
  const view = (hosts: HostSummary[], agents?: string[], lang: 'en' | 'ko' = 'en') => (
    <I18nProvider lang={lang}>
      <SettingsDialog
        local
        hosts={hosts}
        firstChat={agents ? { agents, open } : undefined}
        client={client}
        lang={lang}
        section="guide"
        version="0"
        onSection={section}
        onClose={close}
        onLang={vi.fn()}
        onPairing={vi.fn()}
        onConnectRemote={vi.fn()}
      />
    </I18nProvider>
  )
  return { client, open, close, section, view }
}

test('local setup offers installation guidance without an agent and opens a detected assistant', async () => {
  const { open, view, section } = guide()
  const ui = render(view([], [], 'ko'))
  expect(screen.getByText(/설치한 뒤 다시 확인하세요/)).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '로컬 대화 시작' }).disabled).toBe(true)
  expect(screen.getByRole('link', { name: 'Codex' }).getAttribute('href')).toBe(
    'https://developers.openai.com/codex/cli/',
  )
  fireEvent.click(screen.getByRole('button', { name: '연결된 AI 열기' }))
  expect(section).toHaveBeenCalledWith('ai')
  ui.rerender(view([], ['Codex'], 'ko'))
  expect(screen.getByText(/Codex로 대화를 시작할 폴더를 선택하세요/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '로컬 대화 시작' }))
  expect(open).toHaveBeenCalledOnce()
})

test('connected remote setup checks the default agent, offers a fix and retries unavailable checks', async () => {
  const { client, view, close } = guide()
  client.settings.launch = vi
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ ...ready, agents: [] })
    .mockResolvedValueOnce(ready)
  render(view([remote]))
  expect(screen.getByText('Chat on a remote computer')).toBeTruthy()
  const progress = () => screen.findByRole<HTMLProgressElement>('progressbar', { name: 'Setup progress' })
  expect((await progress()).value).toBe(0)
  const retry = () => fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
  retry()
  expect(await screen.findByText('Enable an agent on this computer, then reload.')).toBeTruthy()
  retry()
  expect((await progress()).value).toBe(1)
  expect((await progress()).max).toBe(2)
  fireEvent.click(screen.getByRole('button', { name: 'Back to chats' }))
  expect(close).toHaveBeenCalledOnce()
})

test('an offline start recovers automatically and discards replies from the previous connection', async () => {
  const { client, view } = guide()
  let finish!: (s: LaunchState) => void
  const pending = new Promise<LaunchState>((done) => {
    finish = done
  })
  client.settings.launch = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(ready)
  const offline = connectedHost({ ...remote, state: 'disconnected' })
  const ui = render(view([offline]))
  expect(screen.getByText(/Pitter will retry automatically/)).toBeTruthy()
  expect(screen.getByText('Chat on a remote computer')).toBeTruthy()
  ui.rerender(view([remote]))
  expect(client.settings.launch).toHaveBeenCalledWith(remote.id)
  ui.rerender(view([offline]))
  expect(screen.queryByRole('progressbar')).toBeNull()
  ui.rerender(view([remote]))
  const p = await screen.findByRole<HTMLProgressElement>('progressbar', { name: 'Setup progress' })
  expect(p.value).toBe(1)
  await act(async () => finish({ ...ready, agents: [] }))
  expect(p.value).toBe(1)
})
