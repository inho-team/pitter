import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { AssistantPersonal } from '../src/team/AssistantPersonal.js'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'
import { I18nProvider } from '../src/i18n/index.js'

test('settings show the source, export edits and allow reminders to be stopped', async () => {
  const store = createPitterStore(fakeClient().client)
  await store.personal({ op: 'remember', text: 'Mock fact' })
  render(
    <I18nProvider lang="en">
      <AssistantPersonal store={store} onClose={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByText(/Memory and reminders/))
  await screen.findByText(/Chat command/)
  fireEvent.click(screen.getByText('Edit'))
  fireEvent.change(screen.getByLabelText('Saved memories'), { target: { value: 'Updated fact' } })
  fireEvent.click(screen.getByText('Save memory'))
  await screen.findByText('Updated fact')
  expect(decodeURIComponent(screen.getByText('Export JSON').getAttribute('href')!)).toContain('Updated fact')
  fireEvent.click(screen.getByText('Delete'))
  expect(screen.getByText('Updated fact')).toBeTruthy()
  fireEvent.click(screen.getByText('Confirm deletion'))
  await waitFor(() => expect(screen.queryByText('Updated fact')).toBeNull())
  const toggle = screen.getByLabelText('Enable reminders')
  fireEvent.click(toggle)
  await waitFor(async () => expect((await store.personal()).rules.enabled).toBe(true))
  fireEvent.click(toggle)
  await waitFor(async () => expect((await store.personal()).rules.enabled).toBe(false))
})

test('the two briefing times and switches can be changed independently', async () => {
  const store = createPitterStore(fakeClient().client)
  render(<AssistantPersonal store={store} onClose={() => {}} />)
  fireEvent.click(screen.getByText(/Memory and reminders/))
  const evening = await screen.findByLabelText('Evening briefing')
  expect(screen.getByLabelText('Morning briefing time')).toHaveProperty('value', '08:00')
  expect(screen.getByLabelText('Evening briefing time')).toHaveProperty('value', '20:00')
  fireEvent.click(evening)
  await waitFor(() => expect(evening).toHaveProperty('checked', true))
  fireEvent.change(screen.getByLabelText('Evening briefing time'), { target: { value: '19:30' } })
  await waitFor(async () =>
    expect((await store.personal()).rules).toMatchObject({
      digest: false,
      evening: true,
      at: '08:00',
      eveningAt: '19:30',
    }),
  )
})

test('assistant controls opt in independently and save snoozes', async () => {
  const store = createPitterStore(fakeClient().client)
  render(
    <I18nProvider lang="en">
      <AssistantPersonal store={store} onClose={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByText(/Memory and reminders/))
  const ask = await screen.findByLabelText('Unanswered questions and approvals')
  expect(ask).toHaveProperty('checked', false)
  fireEvent.click(ask)
  await waitFor(() => expect(ask).toHaveProperty('checked', true))
  expect((await store.personal()).rules.triggers?.idleTicket.enabled).toBe(false)
  const minutes = screen.getAllByLabelText('Wait (minutes)')[0]!
  fireEvent.change(minutes, { target: { value: '25' } })
  fireEvent.blur(minutes)
  await waitFor(async () => expect((await store.personal()).rules.triggers?.staleAsk.minutes).toBe(25))
  fireEvent.change(screen.getAllByLabelText('Snooze')[0]!, { target: { value: 'week' } })
  await waitFor(async () => expect((await store.personal()).snoozes?.upcoming).toBeDefined())
  expect(screen.getByText(/trigger.schedule/)).toBeTruthy()
})

test('cleanup begins at 160 and only an approved pair is merged', async () => {
  const store = createPitterStore(fakeClient().client)
  for (let i = 0; i < 160; i++) await store.personal({ op: 'remember', text: 'Example color ' + i })
  render(
    <I18nProvider lang="en">
      <AssistantPersonal store={store} onClose={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByText(/Memory and reminders/))
  await screen.findByText(/160\/200/)
  fireEvent.click(screen.getByText('Review memories for cleanup'))
  expect((await store.personal()).facts).toHaveLength(160)
  fireEvent.click(screen.getAllByText('Merge as shown')[0]!)
  await screen.findByText(/159\/200/)
  expect((await store.personal()).facts[0]).toMatchObject({ confirmed: true })
})
