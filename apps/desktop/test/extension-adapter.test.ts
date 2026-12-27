import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, Input, Menu, Session, WebContents } from 'electron'
import { expect, test, vi, onTestFinished } from 'vitest'
import { matches, pressesMenu } from '../src/extensions/accelerator.js'
import { createExtensions } from '../src/extensions/index.js'
import {
  browserManager as tabs,
  browserSessionRegistry as registry,
  createBrowserTabInRenderer,
  kindOf,
  hostOf,
  setHost,
  setLoader,
  translateMain,
} from '../src/extensions/orca-shims.js'
import type { ExtensionHost } from '../src/extensions/types.js'

vi.mock('electron', () => ({}))
const profile = { id: 'work', partition: 'persist:pitter-browser-work-123', label: 'Work' }
function connect() {
  const guest = { id: 1 } as WebContents
  const screen = { id: 2, getType: () => 'window' } as WebContents
  const openTab = vi.fn(() => 'new')
  const host: ExtensionHost = {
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
  setHost(host)
  return { guest, screen, openTab }
}

test('unloaded tabs retain their workspace but no longer identify a live guest', async () => {
  const { guest, screen, openTab } = connect()
  expect(kindOf(guest)).toBe('webview')
  expect(hostOf(guest)).toBe(screen)
  expect(kindOf(screen)).toBe('window')
  expect(hostOf(screen)).toBeUndefined()
  expect(tabs.getRendererContextForGuest(1)).toEqual({ browserPageId: 'live', renderer: screen })
  expect(tabs.getGuestWebContentsId('asleep')).toBeNull()
  expect(tabs.getWorkspaceIdForPage('asleep')).toBe('asleep')
  expect(tabs.getPageIdsOfTab('closed')).toEqual([])
  expect(tabs.getWebContentsIdByTabId()).toEqual(new Map([['live', 1]]))
  expect(tabs.getTabIdForWebContentsId(1)).toBe('live')
  expect(tabs.getOwningTabIdForGuestWebContentsId(2)).toBeNull()
  await expect(
    createBrowserTabInRenderer(null, 'data:text/html,', undefined, 'work', undefined, false),
  ).resolves.toEqual({ browserPageId: 'new' })
  expect(openTab).toHaveBeenCalledWith({ profile: 'work', url: 'about:blank', active: false })
})

test('session attachment is idempotent, tracks reactivation and rejects unknown profiles', async () => {
  connect()
  let current: Session | null = null
  const attach = vi.fn(() => (current = {} as Session))
  const trackIdle = vi.fn()
  setLoader({ attach, sessionFor: () => current, trackIdle })
  expect(registry.listProfiles()).toEqual([{ ...profile, scope: 'isolated', source: null }])
  expect(registry.resolveKnownPartition('work')).toBe(profile.partition)
  expect(registry.profileIdForPartition(profile.partition)).toBe('work')
  expect(await registry.attachExtensions('gone')).toBe(false)
  expect(await registry.attachExtensions('work')).toBe(true)
  expect(await registry.attachExtensions('work')).toBe(true)
  expect(attach).toHaveBeenCalledExactlyOnceWith(registry.getProfile('work'), ['reader'])
  expect(registry.profileIdForSession(attach.mock.results[0]!.value)).toBe('work')
  const again = trackIdle.mock.calls[0]![2]
  current = null
  expect(await again()).toBe(true)
  expect(attach).toHaveBeenCalledTimes(2)
  expect(translateMain('extensions.importFailed', 'failed', { browser: 'Demo' })).toContain('Demo의 확장 프로그램')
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
