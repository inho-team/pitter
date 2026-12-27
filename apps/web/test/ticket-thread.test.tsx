import { applyChannelAction, emptyChannels } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { mockTeams, mockTickets } from '../src/api/mock/teams.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

test('only the matching worker can return to the assigned ticket and reopen its thread', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const data = emptyChannels()
  const thread = { roomId: 'dm:m1', threadId: crypto.randomUUID() }
  const ticket = { ...mockTickets()[0]!, thread }
  fake.tickets.tickets = [ticket]
  fake.teams.members = mockTeams().members
  applyChannelAction(
    data,
    { kind: 'post', id: thread.threadId, roomId: thread.roomId, text: 'Trace this ticket' },
    fake.teams.members,
  )
  const run = data.runs[0]!
  run.ticketId = ticket.id
  run.workers = [
    {
      hostId: 'h1',
      sessionId: 'worker',
      id: 'task',
      state: 'working',
      worktreeId: 'wt-main',
      agent: 'claude',
      title: 'Inspect',
    },
  ]
  fake.client.channels.list = async () => data
  const store = createPitterStore(fake.client)
  const { container } = render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await act(async () => store.attachAgent('h2', 'worker'))
  const header = () => within(container.querySelector<HTMLElement>('.ch-top')!)
  expect(header().queryByRole('button', { name: 'PIT-40' })).toBeNull()
  await act(async () => store.attachAgent('h1', 'worker'))
  fireEvent.click(header().getByRole('button', { name: 'PIT-40' }))
  fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }))
  expect(store.get().tabs.find((x) => x.id === store.get().activeTabId)).toMatchObject({
    kind: 'room',
    roomId: thread.roomId,
    thread: thread.threadId,
  })
  expect(fake.ticketCalls).toEqual([])
  expect(screen.getByRole('button', { name: /PIT-40 · Record/ })).toBeTruthy()
})
