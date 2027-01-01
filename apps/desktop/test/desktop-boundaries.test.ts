import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { clipboard, dialog, ipcMain, globalShortcut } from 'electron'
import { listenBrowser } from '../src/browser-ipc.js'
import { listenDesktop, remoteTrack } from '../src/desktop-ipc.js'
import { listenCaffeinate } from '../src/caffeinate-ipc.js'
import { createCaffeinate } from '../src/caffeinate.js'
import { computerStop } from '../src/computer-stop.js'
import { desktopOptions } from '../src/desktop-options.js'
import {
  BROWSER_PLACE,
  BROWSER_CAPTURE,
  BROWSER_COPY,
  BROWSER_INSERT,
  PASSWORDS,
  EXTENSIONS,
  CAFFEINATE_SET,
  CAFFEINATE_GET,
  DESKTOP_GET,
  DESKTOP_PATCH,
  UPDATE_NOW,
} from '../src/commands.js'
import type { DesktopBrowserHost } from '../src/browser-host/contracts.js'

vi.mock('electron', () => ({
  app: { runningUnderARM64Translation: false, getLocale: () => 'en' },
  globalShortcut: { register: vi.fn(() => true), unregister: vi.fn(), isRegistered: vi.fn(() => true) },
  ipcMain: { on: vi.fn(), handle: vi.fn() },
  clipboard: { writeText: vi.fn() },
  dialog: { showMessageBox: vi.fn() },
}))

const sender = {} as Electron.WebContents
const allowed = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => e.sender === sender
function invoke(channel: string, local: boolean, ...args: unknown[]) {
  const handler = vi.mocked(ipcMain.handle).mock.calls.find(([key]) => key === channel)![1]
  return handler({ sender: local ? sender : {} } as Electron.IpcMainInvokeEvent, ...args)
}

test('browser IPC refuses page senders before accessing clipboard, passwords or extension actions', async () => {
  const browser = { place: vi.fn(), capture: vi.fn(), insertText: vi.fn(), passwords: vi.fn(), extensions: vi.fn() }
  listenBrowser(Object.assign(browser, {} as DesktopBrowserHost), allowed)
  const place = vi.mocked(ipcMain.on).mock.calls.find(([key]) => key === BROWSER_PLACE)![1]
  Reflect.apply(place, null, [{}, 'tab', null])
  expect(browser.place).not.toHaveBeenCalled()
  Reflect.apply(place, null, [{ sender }, 'tab', null])
  expect(browser.place).toHaveBeenCalledWith('tab', null)
  expect(invoke(BROWSER_CAPTURE, false, 'tab')).toBe('')
  expect(invoke(BROWSER_INSERT, false, 'tab', 'test')).toBe(false)
  expect(invoke(PASSWORDS, false, {})).toEqual({ failed: 'unavailable' })
  expect(invoke(EXTENSIONS, false, {})).toEqual({ ok: false, why: 'off' })
  expect(invoke(BROWSER_COPY, false, { text: 'book' })).toBe(false)
  expect(clipboard.writeText).not.toHaveBeenCalled()
  for (const handler of [browser.capture, browser.insertText, browser.passwords, browser.extensions])
    expect(handler).not.toHaveBeenCalled()
  expect(await invoke(BROWSER_COPY, true, { text: 'book' })).toBe(true)
  expect(clipboard.writeText).toHaveBeenCalledWith('book')
  expect(await invoke(BROWSER_COPY, true, {})).toBe(false)
})

test('only local desktop settings can change the release track and invalidate update state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'settings-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const options = desktopOptions(join(dir, 'options'))
  const update = Object.assign(vi.fn(), {
    news: vi.fn(),
    act: vi.fn(),
    refresh: vi.fn(),
    reset: vi.fn(),
    atStart: vi.fn(),
    confirm: vi.fn(),
    rollback: vi.fn(),
    stay: vi.fn(),
  })
  const sync = vi.fn()
  listenDesktop(options, update, allowed, sync)
  expect(invoke(DESKTOP_GET, false)).toBeNull()
  expect(invoke(DESKTOP_PATCH, false, { updateTrack: 'nightly' })).toBeNull()
  expect(invoke(UPDATE_NOW, false)).toBe(false)
  expect(sync).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
  const track = remoteTrack(options, update)
  const next = track.current === 'nightly' ? 'stable' : 'nightly'
  for (let i = 0; i < 2; i++)
    expect(invoke(DESKTOP_PATCH, true, { updateTrack: next })).toMatchObject({ options: { updateTrack: next } })
  expect(update.reset).toHaveBeenCalledOnce()
  expect(sync).toHaveBeenCalledTimes(2)
  track.set(track.current)
  expect(options.get().updateTrack).toBe(track.current)
  expect(invoke(UPDATE_NOW, true)).toBe(true)
  expect(update).toHaveBeenCalledOnce()
})

test('invalid or foreign sleep settings cannot start a power blocker', () => {
  const blocker = { start: vi.fn(() => 1), stop: vi.fn(), isStarted: () => true }
  const awake = createCaffeinate({ blocker, load: () => ({ mode: 'off' }), save: vi.fn() })
  listenCaffeinate(ipcMain, allowed, awake)
  expect(invoke(CAFFEINATE_GET, false)).toBeUndefined()
  expect(invoke(CAFFEINATE_SET, false, { mode: 'on' })).toBeUndefined()
  expect(invoke(CAFFEINATE_SET, true, { mode: 'other' })).toMatchObject({ active: false })
  expect(blocker.start).not.toHaveBeenCalled()
  expect(invoke(CAFFEINATE_SET, true, { mode: 'on', screen: true })).toMatchObject({ active: true })
  expect(blocker.start).toHaveBeenCalledWith('prevent-display-sleep')
})

test('a stop confirmation cannot overlap a resume and unlocks after dismissal', async () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  onTestFinished(() => {
    Object.defineProperty(process, 'platform', platform)
  })
  Object.defineProperty(process, 'platform', { value: 'win32' })
  expect(computerStop('unused', true)).toEqual({})
  const guard = computerStop('unused', false).computerGuard!
  const stop = vi.fn()
  const unsubscribe = guard.watch(stop)
  expect(guard.state()).toBe('armed')
  expect(globalShortcut.register).toHaveBeenCalledWith('Control+Alt+Shift+F10', stop)
  expect(globalShortcut.register).toHaveBeenCalledWith('Control+Alt+Shift+Escape', stop)
  unsubscribe()
  expect(globalShortcut.unregister).toHaveBeenCalledTimes(2)
  expect(globalShortcut.unregister).toHaveBeenCalledWith('Control+Alt+Shift+F10')
  expect(globalShortcut.unregister).toHaveBeenCalledWith('Control+Alt+Shift+Escape')
  expect(guard.state()).toBe('unarmed')
  vi.mocked(dialog.showMessageBox)
    .mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    .mockResolvedValueOnce({ response: 1, checkboxChecked: false })
  const first = guard.confirm('stop')
  expect(await guard.confirm('resume')).toBe(false)
  expect(await first).toBe(false)
  expect(dialog.showMessageBox).toHaveBeenCalledOnce()
  expect(await guard.confirm('resume')).toBe(true)
})
