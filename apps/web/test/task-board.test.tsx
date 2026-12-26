import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi } from 'vitest'
import { CliTask } from '@pitter/protocol'
import { TaskBoard } from '../src/ticket/TaskBoard.js'
import { fakeClient } from './fake-client.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'

test('offers only the listed decisions and never grants permission', async () => {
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
  const fake = fakeClient({ hosts: [], trees: {} })
  const board = vi.fn(async () => [task, { ...task, id: 'tk_b', state: 'working' as const, now: 'attention' as const }])
  fake.client.tickets.board = board
  render(
    <I18nProvider lang="en">
      <TaskBoard store={createPitterStore(fake.client)} tickets={[]} onOpen={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByText('Assigned work'))
  fireEvent.click(await screen.findByRole('button', { name: 'CSV' }))
  await waitFor(() => expect(board).toHaveBeenCalledWith({ action: 'decide', answer: 'CSV', id: 'tk_a', version: 2 }))
  expect(screen.queryByRole('button', { name: /approve/i })).toBeNull()
  expect(screen.getByText(/Needs your attention/)).toBeTruthy()
})
