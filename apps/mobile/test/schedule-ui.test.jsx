// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, test, expect, vi } from 'vitest'
import { advance, button, click, content, findButton, pending, render, route, type } from './native'
import { EMPTY } from '../src/state/lists'
import { RequestFailed } from '../src/connection/api'
const api = { list: vi.fn(), save: vi.fn(), google: vi.fn(), events: vi.fn() }
const go = vi.fn()
let Schedule, Month, connection
vi.mock('../src/connection/provider', () => ({ useConnection: () => connection }))
vi.mock('../src/connection/planning', () => ({ schedule: () => api }))
vi.mock('../src/ui/columns', () => ({ useGo: () => go }))
vi.mock('../src/ui/workflow', () => ({ RunCard: () => null, Problem: ({ children }) => <span>{children}</span> }))
const event = {
  id: 'a',
  title: 'Review',
  date: '2026-12-25',
  time: '15:00',
  end: '',
  repeat: 'once',
  note: '',
  ticketId: '',
  alert: false,
  done: [],
}
const snapshot = { revision: 4, items: [event], zone: 'UTC' }
beforeEach(async () => {
  vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
  connection = { session: { kind: 'paired', credentials: {} }, phase: { kind: 'connected' }, lists: EMPTY }
  api.list.mockResolvedValue(snapshot)
  api.google.mockResolvedValue({ connected: false })
  api.events.mockResolvedValue([])
  ;({ default: Schedule } = await import('../app/schedule'))
  ;({ Month } = await import('../src/ui/month'))
})
test('calendar navigation moves across years and the event editor receives the selected date', async () => {
  await render(<Schedule />)
  expect(content()).toContain('December 2026')
  expect(content()).toContain('Review')
  expect(button('Fri, December 25, cal.today, cal.personal').getAttribute('aria-pressed')).toBe('true')
  await click('cal.next')
  expect(content()).toContain('January 2027')
  expect(content()).toContain('cal.empty')
  expect(content()).not.toContain('Review')
  await click('Fri, January 8')
  await click('cal.new')
  expect(go).toHaveBeenCalledWith({ pathname: '/event/[id]', params: { id: 'new', day: '2027-01-08' } })
  await click('cal.today')
  await click('Review, 15:00')
  expect(go).toHaveBeenLastCalledWith({ pathname: '/event/[id]', params: { id: 'a', day: event.date } })
  expect(api.events).not.toHaveBeenCalled()
})
test('month offers six complete weeks and prevents navigating before the first supported month', async () => {
  const pick = vi.fn()
  await render(<Month day="1000-01-01" today="2026-12-25" onPick={pick} />)
  expect(button('cal.prev').disabled).toBe(true)
  expect(document.querySelectorAll('button[aria-pressed]')).toHaveLength(42)
  await click('cal.next')
  expect(pick).toHaveBeenCalledWith('1000-02-01')
})
test('filter and search show matching days only and restore the calendar after clearing', async () => {
  await render(<Schedule />)
  await click('cal.tickets')
  expect(content()).toContain('cal.empty')
  await click('cal.all')
  await type('cal.search', 'revIEw')
  expect(findButton('cal.next')).toBeUndefined()
  expect(content()).toContain('Review')
  await type('cal.search', 'unknown')
  expect(content()).not.toContain('Review')
  await type('cal.search', '')
  expect(content()).toContain('December 2026')
})
test('toggle saves the selected day with its revision and the new snapshot updates the checkbox', async () => {
  const saved = pending()
  api.save.mockReturnValueOnce(saved.promise)
  await render(<Schedule />)
  await click('cal.done, Review')
  expect(api.save).toHaveBeenCalledExactlyOnceWith({ revision: 4, item: { ...event, done: [event.date] } })
  expect(button('cal.done, Review').disabled).toBe(true)
  await act(async () => saved.resolve({ ...snapshot, revision: 5, items: [{ ...event, done: [event.date] }] }))
  expect(button('cal.done, Review').getAttribute('aria-pressed')).toBe('true')
  expect(button('Fri, December 25, cal.today').getAttribute('aria-pressed')).toBe('true')
})
test('a conflicting edit reloads and leaves a renamed event untouched', async () => {
  await render(<Schedule />)
  api.save.mockResolvedValueOnce('conflict')
  api.list.mockResolvedValueOnce({ ...snapshot, revision: 5, items: [{ ...event, title: 'Changed' }] })
  await click('cal.done, Review')
  expect(api.save).toHaveBeenCalledOnce()
  expect(content()).toContain('cal.stale')
  expect(content()).toContain('Changed')
})
test('failed initial load retries on the poll interval and stops after leaving', async () => {
  api.list.mockRejectedValueOnce(new RequestFailed('unreachable'))
  await render(<Schedule />)
  expect(content()).toContain('cal.loadFail')
  await advance(29999)
  expect(api.list).toHaveBeenCalledOnce()
  await advance(1)
  expect(content()).toContain('Review')
  await render(null)
  const count = api.list.mock.calls.length
  await advance(60000)
  expect(api.list).toHaveBeenCalledTimes(count)
})
test('Google results from an old month cannot replace the new month after a delayed reply', async () => {
  api.google.mockResolvedValue({ connected: true })
  const delayed = pending()
  api.events.mockReturnValueOnce(delayed.promise)
  await render(<Schedule />)
  expect(api.events).toHaveBeenCalledWith('2026-12')
  const next = { id: 'external', title: 'Trip', date: '2027-01-08', lastDate: '2027-01-08', time: '', end: '' }
  api.events.mockResolvedValueOnce([next])
  await click('cal.next')
  expect(api.events).toHaveBeenLastCalledWith('2027-01')
  await act(async () => delayed.resolve([]))
  await click('Fri, January 8, cal.google')
  expect(content()).toContain('Trip')
  await click('Trip, cal.allDay · cal.google')
  expect(go).toHaveBeenCalledWith({
    pathname: '/event/[id]',
    params: { id: 'external', from: 'google', month: '2027-01' },
  })
})
test('an event without a time says why its alert cannot be turned on', async () => {
  const { default: Event } = await import('../app/event/[id]')
  route.params = { id: event.id, day: event.date }
  await render(<Event />)
  expect(content()).not.toContain('cal.alertTime')
  await type('cal.start', '')
  expect(content()).toContain('cal.alertTime')
  await type('cal.start', '09:00')
  expect(content()).not.toContain('cal.alertTime')
})
test('event deletion identifies the saved series and waits for confirmation', async () => {
  const { default: Event } = await import('../app/event/[id]')
  route.params = { id: event.id, day: event.date }
  api.list.mockResolvedValue({ ...snapshot, items: [{ ...event, repeat: 'weekly' }] })
  api.save.mockResolvedValue({ ...snapshot, revision: 5, items: [] })
  await render(<Event />)
  await click('cal.remove')
  expect(content()).toContain('Review · December 25, 2026')
  expect(content()).toContain('cal.removeSeries')
  await click('changes.cancel')
  expect(api.save).not.toHaveBeenCalled()
  await click('cal.remove')
  await click('cal.remove')
  expect(api.save).toHaveBeenCalledExactlyOnceWith({ revision: 4, remove: event.id })
})
