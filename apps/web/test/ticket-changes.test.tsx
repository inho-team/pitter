import { ThreadChanges } from '../src/ticket/ThreadChanges.js'
import { emptyChannels, type ChannelRun } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi, onTestFinished } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { TicketLinks } from '../src/ticket/TicketLinks.js'
import { TicketChanges } from '../src/ticket/TicketChanges.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'
import type { Ticket } from '@pitter/protocol'

const workspace = { hostId: 'h1', worktreeId: 'wt-tabs' }
const ticket: Ticket = {
  id: 'ticket',
  number: 3,
  title: 'Review',
  body: '',
  status: 'review',
  link: '',
  tag: '',
  assigneeId: null,
  createdAt: 0,
  updatedAt: 1,
  order: 1,
  workspace,
}
async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  const unsubscribe = store.start()
  onTestFinished(() => {
    unsubscribe()
  })
  await act(() => new Promise<void>((r) => setTimeout(r, 0)))
  store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' })
  const status = vi.spyOn(fake.client.git, 'status')
  const compare = vi.spyOn(fake.client.git, 'compare')
  const afterSave = vi.fn((go: () => void) => go())
  const ui = (t: Ticket) => (
    <I18nProvider lang="en">
      <TicketChanges store={store} ticket={t} afterSave={afterSave} />
    </I18nProvider>
  )
  const expand = () => fireEvent.click(screen.getByText('View changes'))
  return { store, status, compare, ui, expand, fake, afterSave }
}
test('request the linked worktree only on expansion and open staged or committed diffs there', async () => {
  const { store, status, compare, ui, expand, fake, afterSave } = await setup()
  fake.git.status.changes = [{ path: 'a.txt', area: 'staged', status: 'M', added: 3, removed: 2 }]
  const points = { base: 'main', mergeBase: 'a'.repeat(40), head: 'b'.repeat(40) }
  fake.git.compare = { state: 'ready', ...points, files: [{ path: 'moved.txt', status: 'R', oldPath: 'old.txt' }] }
  render(ui(ticket))
  expect(status).not.toHaveBeenCalled()
  expect(compare).not.toHaveBeenCalled()
  expand()
  fireEvent.click(await screen.findByRole('button', { name: 'a.txt' }))
  expect(status).toHaveBeenCalledWith('h1', 'wt-tabs')
  expect(compare).toHaveBeenCalledWith('h1', 'wt-tabs')
  expect(screen.getByText('+3')).toBeTruthy()
  expect(screen.getByText('−2')).toBeTruthy()
  expect(store.get().tabs).toMatchObject([{ ...workspace, path: 'a.txt', diff: { staged: true } }])
  fireEvent.click(screen.getByRole('button', { name: 'moved.txt' }))
  expect(store.get().tabs.at(-1)).toMatchObject({
    ...workspace,
    path: 'moved.txt',
    diff: { ...points, oldPath: 'old.txt' },
  })
  expect(afterSave).toHaveBeenCalledTimes(2)
})
test('a missing ticket location never falls back to the selected worktree', async () => {
  const { status, compare, ui, expand } = await setup()
  render(ui({ ...ticket, workspace: { ...workspace, worktreeId: 'gone' } }))
  expand()
  expect(await screen.findByText(/Changes are unavailable/)).toBeTruthy()
  expect(status).not.toHaveBeenCalled()
  expect(compare).not.toHaveBeenCalled()
})
test('failed lookups hide internal errors and can be refreshed manually', async () => {
  const { ui, expand, status } = await setup()
  status.mockRejectedValueOnce(new Error('git.status: selector_not_found'))
  render(ui(ticket))
  expand()
  expect(await screen.findByText(/Changes are unavailable/)).toBeTruthy()
  expect(screen.queryByText(/selector_not_found/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(status).toHaveBeenCalledTimes(2))
})

test('show the PR next to a thread ticket without exposing a source reference or unsafe URL', () => {
  const url = 'https://github.com/example/app/pull/72'
  const comments = [url, url, url + '?token=private'].map((body, i) => ({ body, id: String(i), createdAt: i }))
  render(<TicketLinks ticket={{ ...ticket, link: '#message-1', comments }} includeComments />)
  expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([url])
})

test('standalone thread reports validated PRs and only the worker location from that conversation', async () => {
  const { store, status, expand } = await setup()
  const root = { id: 'a', roomId: 'r', threadId: 'a', targets: [], at: 1, name: '', author: null, text: '' }
  const link = 'https://github.com/example/app/pull/72'
  const run: ChannelRun = {
    id: 'run',
    messageId: 'a',
    origin: 'a',
    memberId: 'm',
    state: 'done',
    ref: { hostId: 'h1', worktreeId: 'wt-main' },
    workers: [{ ...workspace, id: 'w', agent: 'agent', title: 'Review', state: 'done', sessionId: 's' }],
  }
  const data = {
    ...emptyChannels(),
    messages: [root, { ...root, id: 'reply', author: 'm', runId: 'run', text: `[PR](${link}) ${link}?private=1` }],
    runs: [
      run,
      { ...run, id: 'b', messageId: 'b', flow: { id: 'f', name: 'Other', runId: 'b', number: 1, posted: 0, step: '' } },
    ],
  }
  render(<ThreadChanges data={data} root={root} store={store} />)
  expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([link])
  expect(status).not.toHaveBeenCalled()
  expand()
  await waitFor(() => expect(status).toHaveBeenCalledExactlyOnceWith('h1', 'wt-tabs'))
})
