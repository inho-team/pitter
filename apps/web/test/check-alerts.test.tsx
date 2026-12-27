import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { CheckAlerts } from '../src/git/CheckAlerts.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

test('a cold notification link waits for the matching worktree and Fix only prepares a draft', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await store.refreshTree('h1')
  const target = 'a'.repeat(64)
  history.replaceState(null, '', '/?checks=' + target)
  render(
    <I18nProvider lang="en">
      <CheckAlerts store={store} lang="en" />
    </I18nProvider>,
  )
  expect(location.search).toBe('')
  act(() => {
    fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
    fake.emit({
      v: 1,
      type: 'reviews.changed',
      reviews: [
        {
          hostId: 'h1',
          worktreeId: 'wt-main',
          target,
          status: {
            ...fake.pr.status,
            pr: {
              number: 7,
              url: 'https://example.com/7',
              state: 'open',
              title: 'Feature',
              checks: 'failure',
              head: 'abc',
            },
          },
          checks: [{ name: 'failed build', url: null, status: 'completed', conclusion: 'failure' }],
        },
      ],
    })
  })
  expect(screen.getByRole('dialog', { name: '#7 · Feature' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' }).value).toContain('failed build')
  expect(fake.review.sent).toEqual([])
})
