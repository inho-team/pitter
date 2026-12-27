import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { DesktopUpdate } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { UpdateBanner } from '../src/chrome/UpdateBanner.js'
import { AppUpdateTool } from '../src/chrome/AppUpdateTool.js'
import { I18nProvider } from '../src/i18n/index.js'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
afterEach(() => {
  cleanup()
  delete window.pitter
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

async function rig(
  update: Partial<DesktopUpdate>,
  activity = { terminals: 0, sessions: [] as { status: string }[], unsaved: 0 },
  lang: 'en' | 'ko' = 'en',
) {
  const news: DesktopUpdate = {
    version: '1.2.0',
    phase: 'available',
    ready: false,
    notes: [{ body: 'First line\nSecond line', version: '1.2.0', name: '', published: '' }],
    ...update,
  }
  const run = vi.fn(async () => true)
  const check = vi.fn(async () => true)
  const updates = { get: async () => ({ update: news }), act: run, check, onUpdate: () => () => {} }
  window.pitter = {
    sessionToken: '',
    appVersion: '1.1.0',
    platform: lang === 'ko' ? 'darwin' : 'win32',
    remote: lang !== 'ko',
    updates,
  }
  await act(async () => {
    render(
      <I18nProvider lang={lang}>
        <UpdateBanner {...activity} notify={vi.fn()} />
        <AppUpdateTool notify={vi.fn()} />
      </I18nProvider>,
    )
  })
  return { run, check }
}
const button = (name: string) => screen.getByRole('button', { name })
const verified = { phase: 'verified', ready: true } as const
const snoozedUntil = new Date(Date.now() + 86400000).toISOString()

test('remote window offers only banner actions and a one-line summary', async () => {
  const { run } = await rig({})
  const banner = screen.getByRole('status')
  expect(banner.getAttribute('aria-live')).toBe('polite')
  expect(banner.textContent).toContain('Pitter 1.2.0 is available')
  expect(banner.textContent).toContain('First line')
  expect(banner.textContent).not.toContain('Second line')
  expect(screen.getAllByRole('button')).toHaveLength(3)
  for (const [label, action] of [
    ['Download', 'download'],
    ['Later', 'later'],
    ['Release notes', 'openRelease'],
  ] as const) {
    fireEvent.click(button(label))
    expect(run).toHaveBeenLastCalledWith(action, '1.2.0')
  }
})
test('reports progress and disables actions', async () => {
  await rig({ phase: 'downloading', progress: 42 })
  expect(screen.getByRole('status').textContent).toContain('Downloading 42%')
  for (const b of screen.getAllByRole('button')) expect(b.hasAttribute('disabled')).toBe(true)
})
test('an idle Mac opens the verified installer directly and explains the DMG', async () => {
  const { run } = await rig(verified, undefined, 'ko')
  expect(screen.getByRole('status').textContent).toContain('Pitter 1.2.0 준비됨')
  screen.getByText(/응용 프로그램 폴더/)
  fireEvent.click(button('지금 재시작'))
  expect(run).toHaveBeenCalledWith('install', '1.2.0')
  expect(screen.queryByRole('alertdialog')).toBeNull()
})
test.each([
  { terminals: 2, sessions: [{ status: 'working' }, { status: 'attention' }, { status: 'idle' }], unsaved: 1 },
  { terminals: 0, sessions: [], unsaved: 1 },
  { terminals: 1, sessions: [], unsaved: 0 },
  { terminals: 0, sessions: [{ status: 'attention' }], unsaved: 0 },
])('requires explicit consent for active work %o', async (activity) => {
  const { run } = await rig(verified, activity)
  fireEvent.click(button('Restart now'))
  const dialog = screen.getByRole('alertdialog')
  expect(document.activeElement).toBe(button('Cancel'))
  if (activity.unsaved) expect(dialog.textContent).toContain('unsaved changes')
  if (activity.terminals === 2) expect(dialog.textContent).toContain('2 terminals and 2 agents')
  fireEvent.click(button('Cancel'))
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(button('Restart now'))
  fireEvent.click(button('Restart'))
  expect(run).toHaveBeenCalledWith('install', '1.2.0')
})
test('snooze leaves the manual check icon', async () => {
  const { check } = await rig({ snoozedUntil })
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(screen.getByRole('button'))
  expect(check).toHaveBeenCalledOnce()
})
test('mandatory ignores snooze and cannot be dismissed', async () => {
  await rig({ mandatory: true, snoozedUntil, muted: true })
  const dialog = screen.getByRole('alertdialog', { name: 'Update required' })
  expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false)
  expect(screen.queryByText('Later')).toBeNull()
  button('Download')
})
test('Store packages offer only the Store link', async () => {
  const { run } = await rig({ store: true, version: '' })
  expect(screen.getAllByRole('button')).toHaveLength(1)
  fireEvent.click(button('Open store'))
  expect(run).toHaveBeenCalledWith('openStore', '')
})
test('off hides unverified automatic offers', async () => {
  await rig({ muted: true })
  expect(screen.queryByRole('status')).toBeNull()
})
