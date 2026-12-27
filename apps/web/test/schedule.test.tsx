import { fireEvent, render, screen } from '@testing-library/react'
import { test, expect, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { pick, shownIn, typeDigits } from './fields.js'
import { fakeClient } from './fake-client.js'
import { Schedule } from '../src/schedule/Schedule.js'
test('일정을 등록하고 완료, 수정, 삭제한다', async () => {
  const store = createPitterStore(fakeClient().client)
  render(<Schedule store={store} close={() => {}} openTicket={() => {}} />)
  // Match the event label without computing accessible names for the entire calendar grid.
  const open = async (label: string) => fireEvent.click(await screen.findByLabelText(label, { selector: 'button' }))
  const action = (text: string) => screen.getByText(text, { selector: 'button' })
  await open('New event')
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Lunch' } })
  fireEvent.click(action('Save'))
  fireEvent.change(await screen.findByLabelText('Snooze'), { target: { value: 'hour' } })
  await screen.findByText('For 1 hour', { selector: 'small' })
  const item = (await store.client.schedule.list()).items[0]!
  expect((await store.personal()).snoozes?.['event:' + item.id]).toBeDefined()
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Lunch' }))
  await screen.findByRole('checkbox', { name: 'Lunch', checked: true })
  await open('Lunch')
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Coffee' } })
  fireEvent.click(action('Save'))
  await open('Coffee')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const save = vi.spyOn(store.client.schedule, 'save')
  const date = (await store.client.schedule.list()).items[0]!.date
  const remove = action('Delete')
  fireEvent.click(remove)
  expect(confirm.mock.calls[0]?.[0]).toContain('Coffee')
  expect(confirm.mock.calls[0]?.[0]).toContain(
    new Date(date).toLocaleDateString('en', { dateStyle: 'long', timeZone: 'UTC' }),
  )
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(remove)
  await screen.findByText('No events for this day.')
  expect((await store.client.schedule.list()).items).toEqual([])
  vi.restoreAllMocks()
})

test('반복 일정은 해당 날짜만 완료하고 연결한 티켓을 연다', { timeout: 15_000 }, async () => {
  const store = createPitterStore(fakeClient().client)
  await store.createTicket({ title: 'Review' })
  const open = vi.fn()
  render(<Schedule store={store} close={() => {}} openTicket={open} />)
  fireEvent.click(await screen.findByRole('button', { name: 'New event' }))
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Standup' } })
  typeDigits('Date', /month/, '12')
  typeDigits('Date', /day/, '20')
  typeDigits('Date', /year/, '2026')
  expect(shownIn('Date')).toContain('12/20/2026')
  pick('Repeat', 'Weekly')
  pick('Linked ticket', 'PIT-1 · Review')
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Standup' }))
  await screen.findByRole('checkbox', { name: 'Standup', checked: true })
  fireEvent.click(screen.getByRole('button', { name: '2026-12-27' }))
  expect(screen.getByRole('checkbox', { name: 'Standup', checked: false })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'PIT-1' }))
  expect(open).toHaveBeenCalledWith(store.get().tickets[0]!.id)
})

test('빠른 입력을 확인한 뒤 저장하고 주간 보기에서 날짜를 옮긴다', async () => {
  const store = createPitterStore(fakeClient().client)
  render(<Schedule store={store} close={() => {}} openTicket={() => {}} />)
  const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
  fireEvent.change(await screen.findByLabelText('Quick add'), { target: { value: '2026-12-22 오후 2시 회의 #Krill' } })
  await click('Review event')
  expect(shownIn('Start time')).toContain('14:00')
  fireEvent.change(screen.getByRole('combobox', { name: 'List' }), { target: { value: 'Work' } })
  await click('Save')
  await click('Week')
  fireEvent.dragStart(screen.getByRole('button', { name: '회의' }))
  fireEvent.drop(screen.getByRole('button', { name: '2026-12-23' }))
  await screen.findByRole('button', { name: '2026-12-23', pressed: true })
  expect((await store.client.schedule.list()).items[0]).toMatchObject({
    title: '회의',
    list: 'Work',
    tags: ['Krill'],
    date: '2026-12-23',
  })
  await click('Day')
  expect(screen.getByRole('button', { name: '회의' })).toBeTruthy()
})
