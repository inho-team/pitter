import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { test, expect, vi } from 'vitest'
import { CliTask } from '@pitter/protocol'
import { TaskBoard } from '../src/ticket/TaskBoard.js'
import { fakeClient } from './fake-client.js'
import type { PitterClient } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'

const task = CliTask.parse({
  id: 'tk_a',
  state: 'waiting',
  now: 'ok',
  host: 'mac',
  hostId: 'h',
  agent: 'codex',
  sessionId: 's',
  worktreeId: 'w',
  title: 'Fix',
  createdAt: 1,
  updatedAt: 2,
  made: false,
  news: null,
  gate: { question: 'Format?', options: ['CSV', 'JSON'] },
})
function show(board: NonNullable<PitterClient['tickets']['board']>) {
  const fake = fakeClient({ hosts: [], trees: {} })
  fake.client.tickets.board = board
  return render(
    <I18nProvider lang="en">
      <TaskBoard store={createPitterStore(fake.client)} tickets={[]} onOpen={() => {}} />
    </I18nProvider>,
  )
}

test('offers only the listed decisions and never grants permission', async () => {
  const board = vi.fn(async () => [task, { ...task, id: 'tk_b', state: 'working' as const, now: 'attention' as const }])
  show(board)
  expect(await screen.findByRole('heading', { name: 'Assigned work 2' })).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: 'CSV' }))
  await waitFor(() =>
    expect(board).toHaveBeenCalledWith({ action: 'decide', answer: 'CSV', id: 'tk_a', version: 2 }, false),
  )
  expect(screen.queryByRole('button', { name: /approve/i })).toBeNull()
  expect(screen.getByText(/Needs your attention/)).toBeTruthy()
})

test('takes no space without work and keeps finished work folded', async () => {
  const none = vi.fn(async () => [])
  const empty = show(none)
  await waitFor(() => expect(none).toHaveBeenCalled())
  expect(empty.container.textContent).toBe('')
  empty.unmount()
  show(async () => [{ ...task, state: 'done', chatClosed: true }])
  expect(await screen.findByRole('heading', { name: 'Assigned work' })).toBeTruthy()
  expect(screen.getByText('Finished').closest('details')!.open).toBe(false)
})

test('says when the list could not be read and reads it again', async () => {
  const board = vi.fn(async () => [task])
  board.mockRejectedValueOnce(new Error('offline'))
  show(board)
  fireEvent.click(within(await screen.findByRole('alert')).getByRole('button'))
  expect(await screen.findByText('Fix')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})
