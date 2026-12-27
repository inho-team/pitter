import { act, fireEvent, render, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

test('the title bar keeps search and workspace actions together above the tabs', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  const { container } = render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await act(async () => store.attachTerminal('h1', 'term-1', 'zsh'))
  await act(async () => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' }))
  const top = within(container.querySelector<HTMLElement>('.ch-top')!)
  expect(top.getByRole('searchbox')).toBeTruthy()
  expect(top.getByRole('button', { name: 'krill / feat/desktop-tabs' })).toBeTruthy()
  expect(container.querySelector('.ch-head')).toBeNull()
  for (const name of ['Git', 'Files']) {
    fireEvent.click(top.getByRole('button', { name }))
    const panel = within(container.querySelector<HTMLElement>('[data-region="right"]')!)
    expect(panel.getByRole('tab', { name: name === 'Git' ? /^Git\b/ : name, selected: true })).toBeTruthy()
  }
  fireEvent.click(top.getByRole('button', { name: 'Terminal' }))
  expect(fake.sent).toContainEqual(expect.objectContaining({ type: 'terminal.open', worktreeId: 'wt-tabs' }))
})
