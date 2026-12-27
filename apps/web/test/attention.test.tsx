import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { useViewing } from '../src/api/use-viewing.js'
import { App } from '../src/App.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

test('worktree and session menus address the right host and the blue unread mark disappears on read', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="1" />
    </I18nProvider>,
  )
  const toggle = screen.getByRole('button', { name: 'Shared worktrees' })
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle)
  const main = await screen.findByText('main')
  const update = (unread: boolean) =>
    act(() =>
      fake.emit({
        v: 1,
        type: 'agents.changed',
        hostId: 'h1',
        sessions: [summary(unread ? { unread: true } : {})],
        available: [],
      }),
    )
  update(true)
  fireEvent.contextMenu(main)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Mute worktree for 1 hour' }))
  expect(fake.sent.at(-1)).toMatchObject({
    type: 'attention.mute',
    hostId: 'h1',
    scope: 'worktree',
    id: 'wt-main',
    duration: 'hour',
  })
  expect(screen.getByRole('img', { name: 'Unread' })).toBeTruthy()
  fireEvent.contextMenu(screen.getByText('Fix the build'))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Mute session' }))
  expect(fake.sent.at(-1)).toMatchObject({
    type: 'attention.mute',
    hostId: 'h1',
    scope: 'session',
    id: 's1',
    duration: 'always',
  })
  update(false)
  expect(screen.queryByRole('img', { name: 'Unread' })).toBeNull()
})

test('only a focused visible pane reports presence and closes it on blur and unmount', () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  function Pane({ active }: { active: boolean }) {
    useViewing(store, 'h1', 's1', active)
    return null
  }
  try {
    const ui = render(<Pane active={false} />)
    expect(fake.sent).toEqual([])
    ui.rerender(<Pane active />)
    fireEvent(window, new Event('blur'))
    fireEvent(window, new Event('focus'))
    ui.unmount()
    expect(fake.sent).toEqual(
      [true, false, true, false].map((on) => ({ v: 1, type: 'screen.viewing', hostId: 'h1', sessionId: 's1', on })),
    )
  } finally {
    focus.mockRestore()
  }
})
