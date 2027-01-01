import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { TicketDialog } from '../src/ticket/TicketDialog.js'
import { TicketSheet } from '../src/mobile/TicketSheet.js'
import type { Ticket } from '@pitter/protocol'
import { fakeClient } from './fake-client.js'
import { createPitterStore } from '../src/api/store.js'
import { TicketUnread } from '../src/ticket/TicketUnread.js'

const url = 'https://github.com/example/app/pull/72'
const ticket: Ticket = {
  id: 'a',
  number: 2,
  title: 'Fix',
  body: '',
  tag: '',
  assigneeId: null,
  status: 'progress',
  link: '',
  createdAt: 1,
  updatedAt: 1,
  order: 0,
}
for (const View of [TicketDialog, TicketSheet]) {
  test(View.name + ' pages activity as text and clears the badge only at the unread event', async () => {
    const { client } = fakeClient()
    const unsafe = '<img src=x onerror=alert(1)>'
    const item = { ...ticket, id: View.name, lastEventId: 52, othersLastEventId: 52 }
    localStorage.removeItem('pitter.ticket.read.' + item.id + '.1')
    client.tickets.events = async (id, after) => {
      expect(id).toBe(item.id)
      expect([0, 51]).toContain(after)
      const nextAfter = after === 0 ? 51 : 52
      return {
        nextAfter,
        hasMore: !after,
        events: [
          {
            id: nextAfter,
            createdAt: 1,
            kind: after ? 'commented' : 'made',
            actor: { kind: 'member', name: unsafe },
            data: { body: unsafe, title: 'First' },
          },
        ],
      }
    }
    client.tickets.board = async () =>
      ['PIT-2', 'PIT-3'].map((key, i) => ({
        id: key,
        title: i ? 'Unrelated' : 'Prepare release',
        ticket: key,
        agent: 'codex',
        state: 'done' as const,
        now: 'ok' as const,
        hostId: 'h',
        host: 'Host',
        worktreeId: null,
        made: false,
        sessionId: 's',
        createdAt: 2,
        updatedAt: 3,
        news: null,
      }))
    const store = createPitterStore(client)
    store.get().runs.push({
      id: 'run',
      workflowId: 'workflow',
      ticketId: item.id,
      number: 7,
      startedAt: 4,
      endedAt: 5,
      status: 'done',
      trigger: '',
      steps: {},
    })
    const { container } = render(
      <I18nProvider lang="en">
        <TicketUnread ticket={item} />
        <View
          store={store}
          ticket={item}
          members={[]}
          onSave={async () => {}}
          onDelete={async () => {}}
          onStart={() => {}}
          onClose={() => {}}
        />
      </I18nProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }))
    const more = await screen.findByText('Show more activity')
    expect(screen.getByLabelText('Unread changes')).toBeTruthy()
    fireEvent.click(more)
    await screen.findByText(/Commented/)
    expect(screen.getByText(/Commented/).textContent).toContain('Commented · ' + unsafe)
    expect(screen.getByText(/Created this ticket/)).toBeTruthy()
    expect(screen.getByText(/Started · Prepare release/)).toBeTruthy()
    expect(screen.getByText(/Finished · Prepare release/)).toBeTruthy()
    expect(screen.queryByText(/Unrelated/)).toBeNull()
    expect(screen.getAllByText(/#7/)).toHaveLength(2)
    expect(container.querySelector('img[src="x"]')).toBeNull()
    await waitFor(() => expect(screen.queryByLabelText('Unread changes')).toBeNull())
  })
  test(View.name + ' retains the incoming PR and status when saving a title', async () => {
    const onSave = vi.fn(async () => {})
    const ui = (item: Ticket) => (
      <I18nProvider lang="en">
        <View
          ticket={item}
          members={[]}
          onSave={onSave}
          onDelete={async () => {}}
          onStart={() => {}}
          onClose={() => {}}
        />
      </I18nProvider>
    )
    const { rerender } = render(ui(ticket))
    fireEvent.change(screen.getByDisplayValue('Fix'), { target: { value: 'Updated' } })
    rerender(ui({ ...ticket, link: url, status: 'review' }))
    expect(screen.getByRole('link', { name: url }).getAttribute('href')).toBe(url)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title: 'Updated', link: url, status: 'review' })),
    )
  })
  test(View.name + ' links only canonical PR comments and keeps the source message', () => {
    const item = {
      ...ticket,
      link: '#message-123',
      comments: [url, url + '?token=secret'].map((body, i) => ({ id: String(i), body, createdAt: 1 })),
    }
    render(
      <I18nProvider lang="en">
        <View
          ticket={item}
          members={[]}
          onSave={async () => {}}
          onDelete={async () => {}}
          onStart={() => {}}
          onClose={() => {}}
        />
      </I18nProvider>,
    )
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([url])
  })
}
