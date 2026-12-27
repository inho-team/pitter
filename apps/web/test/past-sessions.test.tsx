import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { PastSessionRequest, PastSessionResult } from '@pitter/protocol'
import { createPitterStore } from '../src/api/store.js'
import { PastSessionsPanel } from '../src/chrome/PastSessionsPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

async function fixture(lang: 'en' | 'ko' = 'en') {
  const hosts = [connectedHost(), connectedHost({ id: 'remote', name: 'Other', isLocal: false })]
  const fake = fakeClient({ hosts, trees: { h1: sampleTree, remote: sampleTree } })
  const request = vi.fn(async (input: PastSessionRequest): Promise<PastSessionResult> => {
    const row = {
      agent: 'codex',
      updatedAt: new Date(new Date().getFullYear(), 0, 3, 15, 4, 59).toISOString(),
      deletable: false,
    }
    switch (input.action) {
      case 'list':
        return {
          action: 'list',
          sessions: [
            { ...row, id: 'live', action: 'attach', title: 'Chat on ' + input.hostId },
            { ...row, id: 'past', action: 'resume', title: 'Closed task', deletable: true },
            { ...row, id: 'other', action: 'unavailable', title: 'Old task' },
          ],
        }
      case 'delete':
        return { action: 'deleted' }
      case 'attach':
        return { action: 'chat', sessionId: 'chat' }
      case 'resume':
        return { action: 'terminal', terminalId: 'terminal' }
    }
  })
  fake.client.pastSessions = request
  const store = createPitterStore(fake.client)
  store.start()
  await store.refreshTree('h1')
  await store.refreshTree('remote')
  store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' })
  const attach = vi.spyOn(store, 'attachAgent')
  const terminal = vi.spyOn(store, 'attachTerminal')
  render(
    <I18nProvider lang={lang}>
      <PastSessionsPanel store={store} onOpen={() => {}} />
    </I18nProvider>,
  )
  await screen.findByText('Chat on h1')
  return { fake, request, attach, terminal }
}

test('search and confirmation keep deletion separate from opening a session', async () => {
  const { request, attach, terminal } = await fixture()
  expect(screen.getByText('No supported resume command.').closest('button')?.disabled).toBe(true)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'CLOSED' } })
  expect(screen.queryByText('Chat on h1')).toBeNull()
  fireEvent.click(screen.getByText('Delete record'))
  fireEvent.click(screen.getByText('Cancel'))
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Delete record'))
  fireEvent.click(screen.getByText('Delete permanently'))
  await screen.findByText('No sessions found.')
  expect(request).toHaveBeenLastCalledWith({
    hostId: 'h1',
    worktreeId: 'wt-main',
    action: 'delete',
    id: 'past',
    confirmed: true,
  })
  expect(attach).not.toHaveBeenCalled()
  expect(terminal).not.toHaveBeenCalled()
})

test('device changes and disconnection discard previous results', async () => {
  const { fake, request } = await fixture()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: JSON.stringify(['remote', 'wt-tabs']) } })
  expect(screen.queryByText('Chat on h1')).toBeNull()
  await screen.findByText('Chat on remote')
  expect(request).toHaveBeenLastCalledWith({ hostId: 'remote', worktreeId: 'wt-tabs', action: 'list' })
  act(() =>
    fake.emit({
      v: 1,
      type: 'hosts.changed',
      hosts: [connectedHost(), connectedHost({ id: 'remote', state: 'disconnected' })],
    }),
  )
  expect(screen.queryByText('Chat on remote')).toBeNull()
})

test('explicit clicks attach a live chat or open the resumed terminal', async () => {
  const { attach, terminal } = await fixture()
  fireEvent.click(screen.getByText('Chat on h1'))
  await waitFor(() => expect(attach).toHaveBeenCalledWith('h1', 'chat'))
  expect(terminal).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Closed task'))
  await waitFor(() => expect(terminal).toHaveBeenCalledWith('h1', 'terminal', 'Closed task', 'wt-main'))
})

test('past sessions show minute precision in the app language', async () => {
  await fixture('ko')
  expect(screen.getAllByText('codex · 1월 3일 오후 3:04')).toHaveLength(3)
})
