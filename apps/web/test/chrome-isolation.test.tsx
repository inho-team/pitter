import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { Recovery, log } from '../src/errors/recovery.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const broken = { rail: false, move: false }

vi.mock('../src/chrome/AppRail.js', async (load) => {
  const real = await load<typeof import('../src/chrome/AppRail.js')>()
  return {
    ...real,
    AppRail: (props: Parameters<typeof real.AppRail>[0]) => {
      if (broken.rail) throw new TypeError('rail render')
      return <real.AppRail {...props} />
    },
  }
})
vi.mock('../src/chrome/QuickMove.js', async (load) => {
  const real = await load<typeof import('../src/chrome/QuickMove.js')>()
  return {
    ...real,
    QuickMove: (props: Parameters<typeof real.QuickMove>[0]) => {
      if (broken.move) throw new TypeError('move render')
      return <real.QuickMove {...props} />
    },
  }
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  broken.rail = false
  broken.move = false
})
afterEach(() => {
  log.clear()
  vi.restoreAllMocks()
})

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

async function rig() {
  const store = createPitterStore(fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } }).client)
  render(
    <I18nProvider lang="en">
      <Recovery area="root">
        <App store={store} version="0" renderTab={() => null} />
      </Recovery>
    </I18nProvider>,
  )
  await flush()
}

test('a failing app rail keeps the rest of the app on screen and can be retried', async () => {
  broken.rail = true
  await rig()
  expect(screen.queryByText('Could not display this screen.')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull()
  expect(screen.getByText('Could not display this panel.')).toBeTruthy()
  // The status bar outside the failing rail still renders.
  expect(document.querySelector('.rail')).toBeNull()
  expect(document.querySelector('.kr')).toBeTruthy()
  broken.rail = false
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry this panel' })))
  expect(screen.queryByText('Could not display this panel.')).toBeNull()
  expect(document.querySelector('.rail')).toBeTruthy()
  expect(log.read().map((e) => e.area)).toContain('chrome')
})

test('a failing dialog is dismissible and leaves nothing covering the app', async () => {
  await rig()
  broken.move = true
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Go to' })))
  expect(screen.queryByText('Could not display this screen.')).toBeNull()
  expect(screen.getByText('Could not open this window. Try opening it again.')).toBeTruthy()
  // A failed dialog must not leave a modal layer behind.
  expect(document.querySelector('.ui-backdrop')).toBeNull()
  expect(document.querySelector('[role=dialog]')).toBeNull()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Dismiss' })))
  expect(screen.queryByText('Could not open this window. Try opening it again.')).toBeNull()
  expect(document.querySelector('.notices')).toBeNull()
  // The dialog state is cleared, so the same dialog opens again once it renders.
  broken.move = false
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Go to' })))
  expect(screen.getByRole('dialog', { name: 'Go to' })).toBeTruthy()
  expect(log.read().map((e) => e.area)).toContain('dialog')
})
