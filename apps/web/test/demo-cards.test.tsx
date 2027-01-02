import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { AgentItems } from '../src/agent/AgentItems.js'
import { mockChat } from '../src/api/mock-chat.js'
import { I18nProvider } from '../src/i18n/index.js'

function card(name: string) {
  const { items, working } = mockChat('demo-' + name, 'en')!
  return render(
    <I18nProvider lang="en">
      <AgentItems
        items={items}
        working={working}
        onApprove={() => undefined}
        onAnswer={async () => 'sent'}
        retryLimit={async () => {}}
      />
    </I18nProvider>,
  )
}

test('the limit is shown as a failed turn with a retry action', () => {
  const view = card('usage-limit')
  expect(view.getByText(/limit reached/)).toBeTruthy()
  expect(view.getByRole('button', { name: 'Try again now' })).toBeTruthy()
})

test('the deletion warning and scope are visible before approval', () => {
  const view = card('sensitive')
  expect(view.getByText(/cannot be recovered/)).toBeTruthy()
  expect(view.getByText('drafts/archive')).toBeTruthy()
  const remove = view.getByRole('button', { name: 'Delete permanently' })
  expect(remove.hasAttribute('data-destructive')).toBe(true)
  expect(remove.hasAttribute('data-primary')).toBe(false)
  expect(view.getByRole('button', { name: 'Decline' })).toBeTruthy()
})

test('low memory asks before stopping the task instead of reading like a reply', () => {
  const view = card('resources')
  const warning = view.getByRole('group', { name: 'Memory is low. Stop the link check?' })
  expect(warning.textContent).toContain('15.6 of 16 GB is in use.')
  expect(view.getByRole('button', { name: 'Stop and free 2 GB' })).toBeTruthy()
  expect(view.getByRole('button', { name: 'Keep checking' })).toBeTruthy()
})

test('the guide approval summarizes only the edits being proposed', () => {
  const view = card('approval')
  const files = [...view.container.querySelectorAll('.approval-files li')].map((row) => row.textContent)
  expect(files).toEqual(['guide.md+1−1', 'quickstart.md+1−1'])
})
