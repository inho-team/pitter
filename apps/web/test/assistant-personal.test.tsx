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
      <AssistantPersonal store={store} />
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
  await waitFor(() => expect(screen.queryByText('Updated fact')).toBeNull())
  const toggle = screen.getByLabelText('Enable reminders')
  fireEvent.click(toggle)
  await waitFor(async () => expect((await store.personal()).rules.enabled).toBe(true))
  fireEvent.click(toggle)
  await waitFor(async () => expect((await store.personal()).rules.enabled).toBe(false))
})
