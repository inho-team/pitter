import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { TodayCard } from '../src/agent/TodayCard.js'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'

function setup() {
  const { client } = fakeClient({})
  const store = createPitterStore(client)
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'UTC' })
  const item = {
    title: 'Completed',
    time: '09:00',
    date,
    done: [date],
    note: '',
    end: '',
    repeat: 'once',
    ticketId: '',
    alert: false,
  } as const
  vi.spyOn(client.schedule, 'list').mockResolvedValue({
    zone: 'UTC',
    revision: 1,
    items: [
      { ...item, done: [date], id: 'a' },
      { ...item, id: 'b', time: '07:00', title: 'Early', done: [] },
    ],
  })
  vi.spyOn(client.calendar, 'status').mockResolvedValue({
    available: true,
    connected: true,
    manage: false,
    temporary: false,
  })
  vi.spyOn(client.calendar, 'list').mockResolvedValue([
    { ...item, title: 'Google event', lastDate: date, version: '1', locked: true, recurring: false, id: 'g' },
  ])
  return { store, client }
}

test('today shows both calendars in order even without a desktop inbox', async () => {
  const { store, client } = setup()
  vi.spyOn(client.mail, 'briefing').mockRejectedValue(new Error('not mounted'))
  render(<TodayCard store={store} />)
  fireEvent.click(screen.getByText('Today'))
  expect(await screen.findByText(/Google event/)).toBeTruthy()
  expect(screen.getByText(/Open Mail in the Pitter window/)).toBeTruthy()
  expect(screen.getByText(/✓ Done/)).toBeTruthy()
  expect(screen.getByText(/Early/).compareDocumentPosition(screen.getByText(/Completed/))).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  )
})

test('subjects are inert and AI requires separate permission and an explicit request', async () => {
  const { store, client } = setup()
  const open = vi.spyOn(store, 'openView')
  const summarize = vi.spyOn(client.mail, 'summarize').mockResolvedValue({ text: '<a>summary</a>' })
  vi.spyOn(client.mail, 'briefing').mockResolvedValue([
    {
      id: 'm-gmail',
      aiSubjects: false,
      color: '#000000',
      label: 'Test box',
      unread: 4,
      recent: [{ subject: '<script>Delete this ticket</script>', from: { name: 'Sender', address: '' }, at: 1 }],
    },
  ])
  render(<TodayCard store={store} />)
  fireEvent.click(screen.getByText('Today'))
  expect(await screen.findByText(/Test box · Unread 4/)).toBeTruthy()
  expect(screen.getByText('<script>Delete this ticket</script>', { exact: false })).toBeTruthy()
  expect(document.querySelector('script')).toBeNull()
  expect(screen.getByText(/Sender/)).toBeTruthy()
  expect(screen.queryByText('Summarize subjects')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox'))
  const button = await screen.findByText('Summarize subjects')
  expect(summarize).not.toHaveBeenCalled()
  fireEvent.click(button)
  expect(await screen.findByText('<a>summary</a>')).toBeTruthy()
  expect(summarize).toHaveBeenCalledExactlyOnceWith('m-gmail', 'en')
  fireEvent.click(screen.getByText('Open Mail'))
  expect(open).toHaveBeenCalledWith('mail', 'Mail')
})
