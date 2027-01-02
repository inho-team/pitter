import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { TicketQuestions } from '../src/ticket/TicketQuestions.js'
test('multiple selections wait for confirmation and send one reply bound to the question', () => {
  const send = vi.fn(async () => {})
  const question = {
    eventId: 'q',
    askedAt: 1,
    decisions: [{ prompt: 'Where?', options: [{ label: 'Here' }, { label: 'There' }], recommended: 0, multi: true }],
  }
  render(
    <I18nProvider lang="en">
      <TicketQuestions question={question} disabled={false} send={send} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /Here.*Recommended/ }))
  fireEvent.click(screen.getByRole('button', { name: 'There' }))
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
  expect(send).toHaveBeenCalledWith('Where? → Here, There', 'q')
})
