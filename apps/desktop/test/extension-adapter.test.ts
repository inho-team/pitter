import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, Input, Menu, Session, WebContents } from 'electron'
import { expect, test, vi, onTestFinished } from 'vitest'
import { matches, pressesMenu } from '../src/extensions/accelerator.js'
import { createExtensions } from '../src/extensions/index.js'
import { createEngine } from '../src/extensions/engine.js'
import { makeEntry, permits, localUrl, type Profile } from '../src/extensions/model.js'
import { tabList } from '../src/extensions/tabs.js'
import { storeId, verifyPackage } from '../src/extensions/store.js'
import { session, ipcMain } from 'electron'
import type { ExtensionHost } from '../src/extensions/types.js'

vi.mock('electron', () => ({
  session: { fromPartition: vi.fn() },
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
}))
const profile = { id: 'work', partition: 'persist:pitter-browser-work-123', label: 'Work' }
function connect() {
  const guest = { id: 1, session: {} as Session, getURL: () => 'https://example.test/' } as WebContents
  const screen = { id: 2, send: vi.fn(), getType: () => 'window' } as unknown as WebContents
  const openTab = vi.fn(() => 'new')
  const host: ExtensionHost = {
    dir: '',
    files: '',
    home: '',
    quiet: true,
    change: vi.fn(),
    usesKey: () => false,
    closeTab: vi.fn(),
    showTab: vi.fn(),
    placeDownload: vi.fn(),
    panels: vi.fn(),
    panelKeys: vi.fn(),
    profiles: () => [profile],
    pages: () => [{ id: 'live', contents: guest }],
    tabs: () => ['live', 'asleep'].map((id) => ({ id, profile: 'work', title: id, url: 'about:blank' })),
    window: () => ({ webContents: screen }) as BrowserWindow,
    inside: (wc: WebContents) => wc === guest,
    ids: (list: string, id: string) => (list === 'enabled' && id === 'work' ? ['reader'] : []),
    ko: () => true,
    openTab,
  }
  return { guest, screen, openTab, host }
}

test('sleeping tabs remain visible only in their own profile and new tabs cannot navigate to data URLs', () => {
  const { host, guest, openTab } = connect()
  const tabs = tabList(host)
  const p = { ...profile, ses: guest.session } as Profile
  const e = makeEntry('reader', '', { name: 'Reader', version: '1', manifest_version: 3 }, 'unpacked')
  expect(tabs.all(p, e).map(({ tab }) => tab.discarded)).toEqual([false, true])
  expect(tabs.all(p, e)[0]?.tab).not.toHaveProperty('url')
  expect(tabs.all({ ...p, id: 'other' }, e)).toEqual([])
  tabs.invoke(p, e, 'tabs.create', { url: 'data:text/html,', active: false })
  expect(openTab).toHaveBeenCalledWith({ profile: 'work', url: 'about:blank', active: false })
})

test('a profile attaches once, rejects blocked permissions and unloads its extension', async () => {
  const { host, screen, guest } = connect()
  const dir = mkdtempSync(join(tmpdir(), 'extension-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const id = 'a'.repeat(32)
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 3, version: '1', name: 'Test' }))
  const removeExtension = vi.fn()
  const ses = Object.assign(guest.session, {
    storagePath: dir,
    registerPreloadScript: vi.fn(),
    unregisterPreloadScript: vi.fn(),
    serviceWorkers: { on: vi.fn(), off: vi.fn() },
    extensions: { loadExtension: vi.fn(async () => ({ id, name: 'Test', version: '1' })), removeExtension },
  })
  vi.mocked(session.fromPartition).mockReturnValue(ses)
  const engine = createEngine(host)
  engine.start()
  await Promise.all([engine.ready(profile.partition), engine.ready(profile.partition)])
  expect(session.fromPartition).toHaveBeenCalledExactlyOnceWith(profile.partition)
  const blocked = join(dir, 'blocked')
  mkdirSync(blocked)
  writeFileSync(
    join(blocked, 'manifest.json'),
    JSON.stringify({ manifest_version: 3, version: '1', name: 'Not supported', permissions: ['nativeMessaging'] }),
  )
  expect(await engine.act({ do: 'folder', profile: 'work', path: blocked }, screen)).toMatchObject({ ok: false })
  expect(ses.extensions.loadExtension).not.toHaveBeenCalled()
  expect(await engine.act({ do: 'folder', profile: 'work', path: dir }, screen)).toMatchObject({ ok: true })
  const call = vi.mocked(ipcMain.handle).mock.calls[0]![1]
  const invoke = (session: Session, method: string) =>
    call(
      { sender: { session }, senderFrame: { url: localUrl(id, 'popup.html') } } as Electron.IpcMainInvokeEvent,
      method,
      [],
    )
  expect(() => invoke(ses, 'menu.create')).toThrow('Permission denied')
  expect(() => invoke({} as Session, 'tabs.query')).toThrow('Permission denied')
  expect(await engine.act({ do: 'enable', profile: 'other', id, on: false }, screen)).toEqual({
    ok: false,
    why: 'other',
  })
  expect(removeExtension).not.toHaveBeenCalled()
  expect(await engine.act({ do: 'enable', profile: 'work', id, on: false }, screen)).toEqual({ ok: true })
  expect(removeExtension).toHaveBeenCalledExactlyOnceWith(id)
  expect(() => invoke(ses, 'tabs.query')).toThrow('Permission denied')
  await engine.close()
})

test('host permissions cannot be extended to a similar domain, another scheme or another extension', () => {
  const manifest = { name: 'Reader', version: '1', manifest_version: 3, host_permissions: ['https://*.example.test/*'] }
  expect(permits(manifest, 'https://www.example.test/')).toBe(true)
  expect(permits(manifest, 'https://notexample.test/')).toBe(false)
  expect(permits(manifest, 'http://www.example.test/')).toBe(false)
  expect(() => localUrl('a', 'chrome-extension://b/')).toThrow()
  const id = 'a'.repeat(32)
  expect(storeId('https://chromewebstore.google.com/detail/reader/' + id)).toBe(id)
  expect(storeId('https://example.test/' + id)).toBeUndefined()
  expect(() => verifyPackage(Buffer.alloc(12), id)).toThrow()
})

test('menu roles and explicit accelerators take precedence only with exact modifiers', () => {
  const input = { code: 'KeyZ', meta: true, shift: true, alt: false, control: false } as Input
  const menu = { items: [{ submenu: { items: [{ role: 'redo' }] } }] } as Menu
  expect(pressesMenu(menu, input, true)).toBe(true)
  expect(pressesMenu(menu, input, false)).toBe(false)
  expect(matches('CmdOrCtrl + Shift + Z', { ...input, meta: false, control: true }, false)).toBe(true)
  expect(matches('Command+Plus', { ...input, code: 'Equal' }, true)).toBe(false)
})

test.each([false, true])(
  'partition cleanup preserves used profiles and fails closed on corrupt metadata (broken=%s)',
  async (broken) => {
    const dir = mkdtempSync(join(tmpdir(), 'extensions-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const folder = join(dir, 'Partitions')
    for (const name of ['pitter-browser-work-123', 'pitter-browser-unused', 'other'])
      mkdirSync(join(folder, name), { recursive: true })
    const file = join(dir, 'browser-extensions.json')
    const raw = JSON.stringify({ partitions: { work: broken ? 'persist:unrelated' : profile.partition } })
    writeFileSync(file, raw)
    const openTab = vi.fn(() => 'new')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => {
      error.mockRestore()
    })
    const ext = createExtensions({
      dir,
      files: dir,
      home: dir,
      quiet: true,
      ko: () => false,
      window: () => undefined,
      openTab,
      showTab: vi.fn(),
      closeTab: vi.fn(),
      panels: vi.fn(),
      panelKeys: vi.fn(),
      labelOf: (id) => id,
      move: vi.fn(),
    })
    expect(ext.partitionOf('work')).toBe(broken ? undefined : profile.partition)
    expect(readdirSync(folder).sort()).toEqual(
      broken ? ['other', 'pitter-browser-unused', 'pitter-browser-work-123'] : ['other', 'pitter-browser-work-123'],
    )
    const act = (action: object) => ext.act(action, {} as WebContents)
    expect(await act({ do: 'list', profile: 'off' })).toEqual({
      on: false,
      extensions: [],
      ...(broken ? { broken: true } : {}),
    })
    expect(await act({ do: 'invalid' })).toEqual({ ok: false, why: 'other' })
    if (broken) {
      expect(error).toHaveBeenCalledWith('[pitter] Could not read the extension list')
      expect(await act({ do: 'use', profile: 'work', on: true })).toEqual({ ok: false, why: 'other' })
    }
    expect(await act({ do: 'storePage', profile: 'off' })).toEqual({ ok: true })
    expect(openTab).toHaveBeenCalledWith({ profile: 'off', url: 'https://chromewebstore.google.com/', active: true })
    expect(readFileSync(file, 'utf8')).toBe(raw)
  },
)
