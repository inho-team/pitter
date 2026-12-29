import { EventEmitter } from 'node:events'
import { BrowserWindow, ipcMain, type Session, type WebContents } from 'electron'
import { expect, test, vi } from 'vitest'
import { actions } from '../src/extensions/actions.js'
import { bridge } from '../src/extensions/bridge.js'
import { makeEntry, type Profile } from '../src/extensions/model.js'
import { tabList } from '../src/extensions/tabs.js'
import type { ExtensionHost } from '../src/extensions/types.js'

vi.mock('electron', () => ({ BrowserWindow: vi.fn(), ipcMain: { handle: vi.fn(), removeHandler: vi.fn() } }))

const id = 'a'.repeat(32)
const press = { do: 'press', id, page: 'first', anchor: { x: 400, y: 20, width: 30, height: 30 } } as const

function setup() {
  const worker = { send: vi.fn(), isDestroyed: () => false }
  const ses = { serviceWorkers: { startWorkerForScope: async () => worker } } as unknown as Session
  const entry = makeEntry(
    id,
    '',
    {
      name: 'Reader',
      version: '1',
      manifest_version: 3,
      permissions: ['sidePanel', 'contextMenus', 'tabs'],
      action: { default_popup: 'popup.html', default_title: 'Read' },
      side_panel: { default_path: 'panel.html' },
    },
    'unpacked',
  )
  entry.info.enabled = true
  const profile: Profile = {
    id: 'work',
    partition: 'persist:work',
    label: 'Work',
    entries: new Map([[id, entry]]),
    ses,
    ready: Promise.resolve(),
  }
  const pages = ['first', 'second'].map((page, i) => ({
    id: page,
    contents: { id: i + 1, session: ses, getURL: () => 'https://example.test/' + page } as WebContents,
  }))
  const send = vi.fn()
  const detach = vi.fn()
  const host: ExtensionHost = {
    files: '',
    dir: '',
    home: '',
    quiet: false,
    ko: () => false,
    window: () => ({ webContents: { send }, getContentBounds: () => ({ x: 50, y: 100 }) }) as unknown as BrowserWindow,
    pages: () => pages,
    tabs: () => pages.map(({ id }) => ({ id, profile: profile.id, title: id, url: 'about:blank' })),
    ids: (list, key) => (list === 'pinned' && key === profile.id ? [id] : []),
    panelKeys: () => detach,
    panels: vi.fn(),
    closeTab: vi.fn(),
    showTab: vi.fn(),
    openTab: vi.fn(),
    change: vi.fn(),
    profiles: () => [profile],
    inside: vi.fn(),
    usesKey: vi.fn(),
    placeDownload: vi.fn(),
  }
  const bySession = (s: Session) => (s === ses ? profile : undefined)
  const tabs = tabList(host)
  tabs.activate('first')
  const ui = actions(host, tabs, bySession)
  const api = bridge(host, tabs, ui, bySession, vi.fn())
  api.start()
  const handler = vi.mocked(ipcMain.handle).mock.lastCall![1]
  const invoke = (method: string, ...args: unknown[]) =>
    handler(
      {
        sender: { session: ses },
        senderFrame: { url: `chrome-extension://${id}/options.html` },
      } as Electron.IpcMainInvokeEvent,
      method,
      args,
    )
  return { ui, invoke, send, profile, entry, worker, detach, first: pages[0]!.contents }
}

test('tab overrides preserve shared toolbar settings and only enabled actions reach the worker', async () => {
  const { ui, invoke, worker, send, entry } = setup()
  invoke('action.setTitle', { title: 'Listen' })
  invoke('action.setBadgeText', { tabId: 1, text: '3' })
  invoke('action.setBadgeBackgroundColor', { color: '#123456' })
  invoke('action.setBadgeTextColor', { color: '#ffffff' })
  invoke('action.setPopup', { tabId: 1, popup: '' })
  invoke('action.disable', 1)
  expect(send).toHaveBeenCalledWith('browserExtensions:toolbarChanged', { profileId: 'work' })
  expect(ui.bar('first')?.actions).toMatchObject([
    {
      title: 'Listen',
      pinned: true,
      badgeText: '3',
      badgeBackgroundColor: '#123456',
      badgeTextColor: '#ffffff',
      hasPopup: false,
      enabled: false,
    },
  ])
  expect(ui.bar('second')?.actions).toMatchObject([{ title: 'Listen', badgeText: '', hasPopup: true, enabled: true }])
  expect(await ui.press(press)).toBe(false)
  expect(worker.send).not.toHaveBeenCalled()
  invoke('action.enable', 1)
  expect(await ui.press(press)).toBe(true)
  expect(worker.send).toHaveBeenCalledExactlyOnceWith(
    'pitter:extension',
    'action',
    expect.objectContaining({ id: 1, active: true }),
  )
  entry.info.enabled = false
  expect(ui.bar('first')?.actions).toEqual([])
  expect(await ui.press(press)).toBe(false)
  expect(ui.bar('closed')).toBeNull()
})

function fakePopup() {
  const win = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() }),
    loadURL: vi.fn(async () => {}),
    show: vi.fn(),
    isDestroyed: () => false,
    destroy: vi.fn(() => {
      win.emit('closed')
    }),
  })
  vi.mocked(BrowserWindow)
    .mockClear()
    .mockImplementation(function () {
      return win as unknown as BrowserWindow
    })
  return win
}

test('an extension can request its tab popup even when the button normally opens a panel', async () => {
  const { ui, invoke, send, profile } = setup()
  const win = fakePopup()
  invoke('sidePanel.setPanelBehavior', { openPanelOnActionClick: true })
  invoke('action.setPopup', { tabId: 1, popup: 'custom.html' })
  invoke('action.openPopup')
  expect(send).toHaveBeenCalledWith('browserExtensions:popupRequested', { browserPageId: 'first', extensionId: id })
  expect(await ui.press({ ...press, popupOnly: true })).toBe(true)
  expect(BrowserWindow).toHaveBeenCalledWith(
    expect.objectContaining({
      x: 120,
      y: 150,
      webPreferences: { session: profile.ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
    }),
  )
  expect(win.loadURL).toHaveBeenCalledWith(`chrome-extension://${id}/custom.html`)
  expect(win.show).toHaveBeenCalledOnce()
  expect(win.webContents.setWindowOpenHandler.mock.lastCall![0]()).toEqual({ action: 'deny' })
  const preventDefault = vi.fn()
  win.webContents.emit('will-navigate', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  win.emit('blur')
  expect(win.destroy).toHaveBeenCalledOnce()
})

test('pressing twice dismisses the popup and a failed load leaves no window open', async () => {
  const { ui } = setup()
  const win = fakePopup()
  await ui.press(press)
  await ui.press(press)
  expect(win.destroy).toHaveBeenCalledOnce()
  expect(BrowserWindow).toHaveBeenCalledOnce()
  const failed = fakePopup()
  failed.loadURL.mockRejectedValueOnce(new Error('Missing page'))
  expect(await ui.press(press)).toBe(false)
  expect(failed.show).not.toHaveBeenCalled()
  expect(failed.destroy).toHaveBeenCalledOnce()
})

test('side panels use the owning session, release shortcuts, and close only for their tab', async () => {
  const { ui, invoke, profile, detach } = setup()
  invoke('sidePanel.setPanelBehavior', { openPanelOnActionClick: true })
  expect(await ui.press(press)).toBe(true)
  const panel = ui.tell()[0]!
  expect(panel).toMatchObject({ workspaceId: 'first', extensionId: id })
  const view = Object.assign(new EventEmitter(), {
    session: {} as Session,
    setWindowOpenHandler: vi.fn(),
    loadURL: vi.fn(async () => {}),
  })
  const make = vi.fn(() => view as unknown as WebContents)
  expect(ui.panel(panel.id, make)).toBeUndefined()
  expect(view.loadURL).not.toHaveBeenCalled()
  view.session = profile.ses
  expect(ui.panel(panel.id, make)).toBe(view)
  expect(make).toHaveBeenCalledWith(profile.partition)
  expect(view.loadURL).toHaveBeenCalledWith(`chrome-extension://${id}/panel.html`)
  expect(view.setWindowOpenHandler.mock.lastCall![0]()).toEqual({ action: 'deny' })
  invoke('sidePanel.open', { tabId: 2 })
  invoke('sidePanel.close', { tabId: 1 })
  expect(ui.tell()).toMatchObject([{ workspaceId: 'second' }])
  expect(ui.panel(panel.id, make)).toBeUndefined()
  view.emit('destroyed')
  expect(detach).toHaveBeenCalledOnce()
})

test('menus expose only matching contexts and a click dispatches once to the owning tab', async () => {
  const { ui, invoke, profile, worker, first } = setup()
  invoke('menu.create', { id: 'read', title: 'Read' })
  invoke('menu.create', { id: 'edit', title: 'Edit', contexts: ['action'] })
  expect(ui.menu({ ...profile, id: 'other' }, 'first')).toBeNull()
  expect(ui.pageMenu({ ...first } as WebContents)).toBeNull()
  expect(ui.menu(profile, 'first', id)?.groups).toMatchObject([{ items: [{ key: 'edit' }] }])
  const menu = ui.pageMenu(first)!
  expect(menu.groups).toMatchObject([{ extensionId: id, items: [{ key: 'read' }] }])
  const click = { token: menu.token, extensionId: id, key: 'read' }
  expect(ui.menuClick(click)).toBe(true)
  expect(ui.menuClick(click)).toBe(false)
  await vi.waitFor(() =>
    expect(worker.send).toHaveBeenCalledExactlyOnceWith(
      'pitter:extension',
      'menu',
      { menuItemId: 'read', pageUrl: 'https://example.test/first' },
      expect.objectContaining({ id: 1 }),
    ),
  )
  invoke('menu.remove', 'read')
  expect(ui.pageMenu(first)).toBeNull()
  invoke('menu.removeAll')
  expect(ui.menu(profile, 'first', id)).toBeNull()
})

test('disabled, mismatched, and stale menu clicks do not start an action', async () => {
  const { ui, invoke, first, entry, worker } = setup()
  invoke('menu.create', { id: 'read', title: 'Read' })
  const click = () => ({ token: ui.pageMenu(first)!.token, extensionId: id, key: 'read' })
  expect(ui.menuClick({ ...click(), key: 'unknown' })).toBe(false)
  invoke('menu.update', 'read', { enabled: false })
  expect(ui.menuClick(click())).toBe(false)
  invoke('menu.update', 'read', { enabled: true })
  const stale = click()
  ui.close((_, page) => page === 'first')
  expect(ui.menuClick(stale)).toBe(false)
  const pending = click()
  entry.info.enabled = false
  expect(ui.menuClick(pending)).toBe(false)
  await Promise.resolve()
  expect(worker.send).not.toHaveBeenCalled()
})
