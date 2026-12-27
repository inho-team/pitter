import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { TicketDialog } from '../src/ticket/TicketDialog.js'
import { TicketSheet } from '../src/mobile/TicketSheet.js'
import type { Ticket } from '@pitter/protocol'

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
