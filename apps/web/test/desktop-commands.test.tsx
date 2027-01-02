import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

type Cmd = 'new-terminal' | 'new-browser' | 'close-tab' | 'settings'
let fire: ((c: Cmd) => void) | undefined

afterEach(() => {
  delete (window as { pitter?: unknown }).pitter
  fire = undefined
})

async function setup() {
  window.pitter = {
    sessionToken: 't',
    appVersion: '0',
    platform: 'darwin',
    onCommand: (cb) => {
      fire = cb
      return () => (fire = undefined)
    },
  }
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  return { fake, store }
}

test('menu new-terminal requires an explicit target and retains it across tab changes', async () => {
  const { fake, store } = await setup()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' }))
  act(() => fire!('new-terminal'))
  expect(fake.sent.some((m) => m.type === 'terminal.open')).toBe(false)
  fireEvent.change(screen.getByRole('combobox', { name: 'Worktree for new tabs' }), {
    target: { value: JSON.stringify(['h1', 'wt-tabs']) },
  })
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  act(() => fire!('new-terminal'))
  expect(fake.sent.find((m) => m.type === 'terminal.open')).toMatchObject({ hostId: 'h1', worktreeId: 'wt-tabs' })
})

test('menu close-tab closes the active tab', async () => {
  const { store } = await setup()
  act(() => {
    store.attachTerminal('h1', 'term-1', 'a')
    store.attachTerminal('h1', 'term-2', 'b')
  })
  act(() => fire!('close-tab'))
  expect(
    store.get().tabs.map((t) => (t.kind === 'terminal' ? t.panes[0]!.title : t.kind === 'file' ? t.path : t.title)),
  ).toEqual(['a'])
})

// Draws the whole settings screen, so it can take over 5 seconds when run alongside other groups.
test('menu settings opens settings on General, pairing QR opens phone access', { timeout: 20_000 }, async () => {
  await setup()
  act(() => fire!('settings'))
  expect(await screen.findByRole('dialog', { name: 'Settings' }, { timeout: 10000 })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'General' }).getAttribute('aria-current')).toBe('page')
  await act(() => new Promise((r) => setTimeout(r, 0)))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  // The header ⚙ opens the same dialog. The pairing QR in Daemons switches to the phone access dialog.
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  fireEvent.click(screen.getByRole('button', { name: 'Devices · remote' }))
  fireEvent.click(screen.getByRole('button', { name: 'Add a device' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Show pairing QR' }))
  expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Phone access' })).toBeTruthy()
})

test('menu new-browser opens a browser tab', async () => {
  const { fake } = await setup()
  await act(async () => fire!('new-browser'))
  expect(fake.browserCalls).toEqual(['open about:blank'])
})

test('a missing explicit target cannot redirect a terminal to a different selected worktree', async () => {
  const { fake, store } = await setup()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Worktree for new tabs' }), {
    target: { value: JSON.stringify(['h1', 'wt-tabs']) },
  })
  fake.client.tree = async () =>
    sampleTree.map((repo) => ({ ...repo, worktrees: repo.worktrees.filter((w) => w.id !== 'wt-tabs') }))
  await act(async () => {
    await store.refreshTree('h1')
    store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' })
  })
  act(() => fire!('new-terminal'))
  expect(fake.sent.some((m) => m.type === 'terminal.open')).toBe(false)
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Worktree for new tabs' }).value).toBe('')
})
