import { emptyChannels } from '@pitter/protocol'
import userEvent from '@testing-library/user-event'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { App, DesktopApp } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { mockTeams, mockWorkflows } from '../src/api/mock/teams.js'
import { useCovered } from '../src/browser/cover.js'
import { panelLayoutFor } from '../src/chrome/panel-layout.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const initial = window.innerWidth
const setWidth = (w: number) =>
  act(() => {
    window.innerWidth = w
    window.dispatchEvent(new Event('resize'))
  })
afterEach(() => {
  localStorage.removeItem('pitter.rail.tools.v1')
  localStorage.removeItem('pitter.activity.read.v1')
  localStorage.removeItem('pitter.advancedMode')
  localStorage.removeItem('pitter.panels.v1')
  window.innerWidth = initial
  localStorage.removeItem('pitter.sharedWorktreesOpen')
})

test.each([
  [641, 'drawer', 'drawer'],
  [899, 'drawer', 'drawer'],
  [900, 'docked', 'drawer'],
  [1159, 'docked', 'drawer'],
  [1160, 'docked', 'docked'],
])('width %i', (w, left, right) => expect(panelLayoutFor(w)).toEqual({ left, right }))

/** Also checks whether the center pane is covered (the condition for detaching the native browser page). */
function Cover() {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} data-testid="cover">
      {String(useCovered(ref, true))}
    </div>
  )
}

async function rig(width = 820, lang: 'ko' | 'en' = 'en') {
  setWidth(width)
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang={lang}>
      <App store={store} version="0" renderTab={() => null} />
      <Cover />
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  return { store, fake }
}
const mainTree = { hostId: 'h1', worktreeId: 'wt-main' }
const openLeft = () => fireEvent.click(screen.getByRole('button', { name: 'Open left panel' }))
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('the drawer starts closed and opens with the header button', async () => {
  const { store } = await rig()
  act(() => store.selectWorktree(mainTree))
  expect(screen.queryByRole('dialog')).toBeNull()
  openLeft()
  expect(screen.getByRole('dialog', { name: 'Left panel' })).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Open right panel' }))
  expect(screen.getByRole('dialog', { name: 'Right panel' })).toBeTruthy()
})

test('opening a terminal closes it, and switching tabs inside the panel does not', async () => {
  const { store } = await rig()
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: 'Team' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Channels' }))
  fireEvent.click(screen.getByRole('button', { name: 'Shared worktrees' }))
  fireEvent.click(screen.getByRole('button', { name: /zsh/ }))
  expect(store.get().tabs).toHaveLength(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('choosing a pending session closes the drawer', async () => {
  const { store, fake } = await rig()
  const session = summary({ status: 'attention' })
  act(() => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [session], available: ['claude'] }))
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: /^Needs you/ }))
  expect(store.get().tabs).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: /Fix the build/ }))
  expect(store.get().tabs).toHaveLength(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the tab menu does not go past the right edge of the screen', async () => {
  const { store } = await rig()
  act(() => store.attachTerminal('h1', 'term-1', 'zsh'))
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(180)
  fireEvent.contextMenu(screen.getByRole('tab', { name: /zsh/ }), { clientX: 750, clientY: 60 })
  expect(screen.getByRole('menu').style.left).toBe('632px')
  width.mockRestore()
})

test('pressing the terminal already being viewed closes it too', async () => {
  const { store } = await rig()
  act(() => store.attachTerminal('h1', 'term-1', 'zsh'))
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: 'Shared worktrees' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.click([...dialog.querySelectorAll('button')].find((b) => /zsh/.test(b.textContent ?? ''))!)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('closes on an outside press and Escape', async () => {
  await rig()
  openLeft()
  fireEvent.click(document.querySelector('[data-drawer-backdrop]')!)
  expect(screen.queryByRole('dialog')).toBeNull()
  openLeft()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('widening while open removes the scrim and shows the panel in place', async () => {
  const { store } = await rig()
  act(() => store.selectWorktree(mainTree))
  openLeft()
  setWidth(1440)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.querySelector('[data-drawer-backdrop]')).toBeNull()
  expect(document.querySelector('aside[data-region="left"]')).toBeTruthy()
  expect(document.querySelector('aside[data-region="right"]')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Open left panel' })).toBeNull()
  // Does not open by itself when it narrows again.
  setWidth(820)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('an open drawer counts as covering, so the native page is detached', async () => {
  await rig()
  expect(screen.getByTestId('cover').textContent).toBe('false')
  openLeft()
  await settle()
  expect(screen.getByTestId('cover').textContent).toBe('true')
})

test('Escape does not close the drawer while a dialog is open above it', async () => {
  await rig()
  openLeft()
  fireEvent.click(screen.getByRole('button', { name: 'Add device' }))
  expect(screen.getAllByRole('dialog')).toHaveLength(2)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.getByRole('dialog', { name: 'Left panel' })).toBeTruthy()
})

test('a plain folder hides Git and PR and reads only files', async () => {
  setWidth(1440)
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: [{ ...sampleTree[0]!, folderOnly: true }] } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await settle()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await settle()
  expect(screen.queryByRole('tab', { name: /^Git|^Checks/ })).toBeNull()
  expect(fake.reads).toContain('list:')
  expect(fake.reads.some((r) => r.startsWith('status:'))).toBe(false)
})

test('the files header uses the focused file parent, with a root fallback and no path on older hosts', async () => {
  const { store } = await rig(1440)
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await settle()
  expect(document.querySelector('.tool-path')).toBeNull()
  const file = screen.getByRole('button', { name: 'New file' })
  const folder = screen.getByRole('button', { name: 'New folder' })
  expect(file.title).toBe('New file')
  expect(folder.title).toBe('New folder')
  fireEvent.click(screen.getByRole('treeitem', { name: /^docs/ }))
  await settle()
  fireEvent.focus(screen.getByRole('treeitem', { name: /^a\s*\.md/ }))
  fireEvent.click(folder)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: /Path in the worktree/ }).value).toBe('docs/')
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' }))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'New file' }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: /Path in the worktree/ }).value).toBe('')
})

test('selecting another worktree closes an open file writing dialog', async () => {
  const { store } = await rig(1440)
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: /^New file/i }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' }))
  await settle()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the version shows at the top left only in the app', async () => {
  await rig(1440)
  expect(screen.getByRole('img', { name: 'Pitter' })).toBeTruthy()
  expect(document.querySelector('[data-app-version]')).toBeNull()
  cleanup()
  vi.stubGlobal('pitter', { appVersion: '0' })
  await rig(1440)
  expect(document.querySelector('[data-app-version]')?.textContent).toBe('v0')
  vi.unstubAllGlobals()
})

test('a confirmation (alertdialog) detaches the page even without overlapping', async () => {
  const { rerender } = render(<Cover />)
  expect(screen.getByTestId('cover').textContent).toBe('false')
  rerender(
    <>
      <Cover />
      <div role="alertdialog" aria-modal="true" />
    </>,
  )
  await vi.waitFor(() => expect(screen.getByTestId('cover').textContent).toBe('true'))
})

const rail = () => within(screen.getByRole('navigation', { name: 'App rail' }))
const region = (side: 'left' | 'right') => document.querySelector<HTMLElement>(`aside[data-region="${side}"]`)
const ticketsShown = () =>
  !!region('left') && !!within(region('left')!).queryByRole('heading', { name: /^Tickets/ }) && !region('right')

test('the rail opens tickets on the left, and the list leads to the board', async () => {
  const { store } = await rig(1440)
  const button = rail().getByRole('button', { name: 'Tickets' })
  expect(button.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(button)
  expect(button.getAttribute('aria-pressed')).toBe('true')
  expect(ticketsShown()).toBe(true)
  fireEvent.click(rail().getByRole('button', { name: 'Channels' }))
  expect(button.getAttribute('aria-pressed')).toBe('false')
  expect(ticketsShown()).toBe(false)
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', { name: 'Kanban board' }))
  expect(store.get().tabs).toMatchObject([{ kind: 'view', view: 'board' }])
})

test('in a narrow window the rail opens tickets in the drawer, and the board closes it', async () => {
  await rig(820)
  fireEvent.click(rail().getByRole('button', { name: 'Tickets' }))
  const drawer = within(screen.getByRole('dialog', { name: 'Left panel' }))
  expect(drawer.getByRole('heading', { name: /^Tickets/ })).toBeTruthy()
  fireEvent.click(drawer.getByRole('button', { name: 'Kanban board' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the shortcut and quick move open the ticket list on the left', async () => {
  localStorage.setItem('pitter.shortcuts.v1', JSON.stringify({ tickets: 'Control+Shift+KeyY' }))
  onTestFinished(() => localStorage.removeItem('pitter.shortcuts.v1'))
  await rig(1440)
  fireEvent.keyDown(window, { code: 'KeyY', key: 'Y', ctrlKey: true, shiftKey: true })
  expect(ticketsShown()).toBe(true)
  fireEvent.click(rail().getByRole('button', { name: 'Channels' }))
  fireEvent.click(rail().getByRole('button', { name: 'Go to' }))
  fireEvent.click(screen.getByRole('option', { name: /^Tickets/ }))
  expect(ticketsShown()).toBe(true)
})

test('the right panel has workspace tools only, and none without a workspace or in basic mode', async () => {
  const { store } = await rig(1440)
  const noPanel = () => {
    expect(region('right')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open right panel' })).toBeNull()
    expect(screen.queryByRole('separator', { name: 'Resize right panel' })).toBeNull()
    // The toggle shortcut has nothing to open either.
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l', ctrlKey: true })
    expect(region('right')).toBeNull()
  }
  noPanel()
  act(() => store.selectWorktree(mainTree))
  const tabs = within(region('right')!).getAllByRole('tab')
  expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual(['Files', 'Git', 'Checks', 'Past sessions'])
  cleanup()
  localStorage.setItem('pitter.advancedMode', 'false')
  render(
    <I18nProvider lang="en">
      <DesktopApp store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await settle()
  expect(store.get().selectedWorktree).toEqual(mainTree)
  noPanel()
})

test.each([
  ['ko', '오른쪽 패널 열기', '지난 세션', '기기와 워크트리를 선택하세요.'],
  ['en', 'Open right panel', 'Past sessions', 'Choose a device and worktree'],
] as const)('opens history from the right toolbar in %s', async (lang, open, label, scope) => {
  const { store } = await rig(820, lang)
  act(() => store.selectWorktree(mainTree))
  fireEvent.click(screen.getByRole('button', { name: open }))
  fireEvent.click(screen.getByRole('tab', { name: label }))
  expect(screen.getByRole('combobox', { name: scope })).toBeTruthy()
})

test('the empty notification panel reopens and links to notification settings', async () => {
  await rig(1200)
  const bell = screen.getByRole('button', { name: 'Open notifications' })
  fireEvent.click(bell)
  expect(screen.getByText('Nothing needs you')).toBeTruthy()
  expect(screen.getByText(/When an agent finishes work/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Team' }))
  expect(bell.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(bell)
  const settings = screen.getByRole('button', { name: 'Notification settings' })
  expect(document.activeElement).toBe(settings)
  fireEvent.keyDown(settings, { key: 'Escape' })
  expect(document.activeElement).toBe(bell)
  expect(bell.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(bell)
  fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }))
  expect(await screen.findByText('Notify when work finishes', {}, { timeout: 3000 })).toBeTruthy()
})

test('arrow keys move between pending and recent sessions in the notification panel', async () => {
  const { fake, store } = await rig()
  act(() => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention' }), summary({ sessionId: 's2', title: 'Ship it' })],
      available: [],
    })
    fake.emit({
      v: 1,
      type: 'activity.changed',
      events: [{ kind: 'approved', at: Date.now(), hostId: 'h1', sessionId: 's2' }],
    })
  })
  fireEvent.click(screen.getByRole('button', { name: 'Needs you 1' }))
  const first = screen.getByRole('button', { name: /Fix the build/ })
  const next = screen.getByRole('button', { name: /Ship it.*Approved/ })
  expect(document.activeElement).toBe(first)
  fireEvent.keyDown(first, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(next)
  fireEvent.keyDown(next, { key: 'ArrowUp' })
  expect(document.activeElement).toBe(first)
  await userEvent.keyboard('{ArrowDown}{Enter}')
  expect(store.get().tabs[0]).toMatchObject({ sessionId: 's2' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the timeline shows fifty rows first, then older activity grouped by local day', async () => {
  const { fake } = await rig(1200)
  const now = Date.now()
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  act(() =>
    fake.emit({
      v: 1,
      type: 'activity.changed',
      events: Array.from({ length: 51 }, (_, i) => ({
        kind: 'answered',
        at: i === 50 ? yesterday.getTime() : now,
        sessionId: String(i),
        hostId: 'h1',
      })),
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }))
  expect(screen.getAllByText('Question answered')).toHaveLength(50)
  expect(screen.getByRole('heading', { name: 'Today' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
  expect(screen.getAllByText('Question answered')).toHaveLength(51)
  expect(screen.getByRole('heading', { name: 'Yesterday' })).toBeTruthy()
})

test('the worktree tree starts folded and daily actions remain accessible', async () => {
  await rig(1440)
  const toggle = screen.getByRole('button', { name: 'Shared worktrees' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.querySelector('.workspace-tree')).toBeNull()
  const sidebar = within(toggle.closest('aside')!)
  for (const name of ['Activity', 'Add device']) expect(sidebar.getByRole('button', { name })).toBeTruthy()
  expect(rail().queryByRole('button', { name: 'Work floor' })).toBeNull()
  fireEvent.click(toggle)
  expect(document.querySelector('.workspace-tree')).toBeTruthy()
  fireEvent.click(toggle)
  expect(document.querySelector('.workspace-tree')).toBeNull()
})

test('optional tools appear immediately and survive reopening the app', async () => {
  await rig(1440)
  expect(
    rail()
      .getAllByRole('button')
      .slice(0, 4)
      .map((el) => el.getAttribute('aria-label')),
  ).toEqual(['Workspaces', 'Channels', 'Team', 'Tickets'])
  expect(rail().queryByRole('separator')).toBeNull()
  fireEvent.click(rail().getByRole('button', { name: 'Settings' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: 'SFTP' }))
  expect(rail().getByRole('button', { name: 'SFTP' })).toBeTruthy()
  cleanup()
  await rig(1440)
  fireEvent.click(rail().getByRole('button', { name: 'SFTP' }))
  expect(screen.getByRole('heading', { name: /SFTP/ })).toBeTruthy()
  expect(rail().queryByRole('button', { name: 'SSH' })).toBeNull()
})

test('the add button puts a tool on the rail, opens it and takes it off again', async () => {
  await rig(1440)
  const rail = () => within(screen.getByRole('navigation', { name: 'App rail' }))
  const add = rail().getByRole('button', { name: 'Add tools' })
  fireEvent.click(add)
  const menu = within(screen.getByRole('menu', { name: 'Add tools' }))
  const videos = menu.getByRole('menuitemcheckbox', { name: 'Videos' })
  expect(videos.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(videos)
  expect(videos.getAttribute('aria-checked')).toBe('true')
  expect(rail().getByRole('button', { name: 'Videos' })).toBeTruthy()
  fireEvent.click(videos)
  expect(rail().queryByRole('button', { name: 'Videos' })).toBeNull()
  fireEvent.click(videos)
  fireEvent.keyDown(videos, { key: 'Escape' })
  expect(screen.queryByRole('menu', { name: 'Add tools' })).toBeNull()
  expect(document.activeElement).toBe(add)
  fireEvent.click(rail().getByRole('button', { name: 'Videos' }))
  expect(await screen.findByRole('tab', { name: /Videos/ })).toBeTruthy()
})

test('a workflow decision appears in the inbox without changing the session and browser badge', async () => {
  const { fake } = await rig(1440)
  act(() => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention' })],
      available: [],
    })
    fake.emit({ v: 1, type: 'workflows.changed', ...mockWorkflows(mockTeams().members) })
  })
  expect(document.querySelector('.ch-top .rail-badge')?.textContent).toBe('1')
  fireEvent.click(screen.getByRole('button', { name: 'Needs you 1' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Needs you 2' }))
  const inbox = within(document.querySelector<HTMLElement>('.activity-panel')!)
  expect(inbox.getByText('Approve the release?')).toBeTruthy()
  expect(inbox.getByText('Fix the build')).toBeTruthy()
})

test('marking all activity as read keeps the timeline and pending work', async () => {
  const { fake } = await rig(1440)
  act(() => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention' })],
      available: [],
    })
    fake.emit({
      v: 1,
      type: 'activity.changed',
      events: [{ kind: 'answered', at: Date.now(), hostId: 'h1', sessionId: 's1' }],
    })
  })
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }))
  click('Needs you 1')
  tab('Unread')
  expect(screen.getByText('Question answered')).toBeTruthy()
  click('Mark all as read')
  expect(screen.queryByText('Question answered')).toBeNull()
  click('Channels')
  click('Needs you 1')
  tab('Unread')
  expect(screen.queryByText('Question answered')).toBeNull()
  tab('Needs you 1')
  expect(screen.queryByRole('heading', { name: /Needs you/ })).toBeNull()
  expect(within(document.querySelector<HTMLElement>('.activity-panel')!).getByText('Fix the build')).toBeTruthy()
  tab('All')
  expect(screen.getByText('Question answered')).toBeTruthy()
})

test('a reply in the global timeline opens its thread', async () => {
  setWidth(1440)
  const fake = fakeClient({ hosts: [connectedHost()] })
  const data = emptyChannels()
  data.rooms.push({ id: 'general', name: 'General', leadId: 'm1', participants: [{ memberId: 'm1', ref: null }] })
  const base = { roomId: 'general', threadId: 'root', at: Date.now(), targets: [] }
  data.messages.push(
    { ...base, id: 'root', name: 'Me', author: null, text: 'Question' },
    { ...base, id: 'answer', name: 'Ada', author: 'm1', text: 'Ready for review' },
  )
  fake.client.channels.list = async () => data
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Open notifications' }))
  fireEvent.click(screen.getByRole('button', { name: /Ada.*Ready for review/ }))
  expect(store.get().tabs.find((t) => t.id === store.get().activeTabId)).toMatchObject({
    roomId: 'general',
    thread: 'root',
  })
})
