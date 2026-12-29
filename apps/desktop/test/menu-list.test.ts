import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MenuLine } from '@pitter/protocol'
import type { MenuItemConstructorOptions } from 'electron'
import { expect, test, vi } from 'vitest'

// Checks that menus are built but never shown. capture-cli.test.ts checks role-only labels in the built app.
const build = vi.hoisted(() => (template: MenuItemConstructorOptions[]): object => ({
  items: template.map((i) => ({
    label: i.label ?? `role:${i.role ?? i.type}`,
    type: i.type ?? 'normal',
    enabled: i.enabled ?? true,
    visible: true,
    checked: i.checked ?? false,
    accelerator: i.accelerator,
    submenu: Array.isArray(i.submenu) ? build(i.submenu) : undefined,
    click: () => {
      throw new Error('a menu item was clicked')
    },
  })),
}))
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: build },
  BrowserWindow: class {},
  Tray: class {
    constructor() {
      throw new Error('a tray was created')
    }
  },
  nativeImage: {},
}))
const { captureMenus } = await import('../src/menu-list.js')

const names = (all: MenuLine[]): unknown[] => all.map((m) => (m.items ? [m.label, names(m.items)] : m.label))
const TABLE = 'The menu changed. Update this list, and check the manual entries in scripts/cli-parity.json.'

test('app menu', () => {
  const app = captureMenus(true)('app', 'en')
  expect(names(app), TABLE).toEqual([
    [
      'Pitter',
      [
        'About Pitter',
        'Check for Updates…',
        'Open Previous Installer…',
        'Settings…',
        'Hide Pitter',
        'role:hideOthers',
        'role:unhide',
        'Quit Pitter',
      ],
    ],
    ['File', ['New Terminal', 'New Browser Tab', 'Reopen Closed Browser Tab', 'Go to…', 'Close Tab']],
    'role:editMenu',
    ['View', ['Reload', 'Reload Pitter Window', 'role:toggleDevTools', 'role:togglefullscreen']],
    'role:windowMenu',
  ])
  expect(app[0]!.items![3]).toEqual({ label: 'Settings…', keys: 'CmdOrCtrl+,', enabled: true })
  // An app that cannot check for updates has no such entry in the real menu either.
  expect(captureMenus(false)('app', 'en')[0]!.items!.map((i) => i.label)).not.toContain('Check for Updates…')
  expect(captureMenus(true)('app', 'ko')[0]!.items![3]!.label).toBe('설정…')
})

test('tray menu shows sample devices', () => {
  expect(names(captureMenus(true)('tray', 'en')), TABLE).toEqual([
    'Open Pitter',
    'Check for Updates…',
    '● Example Mac — Connected',
    '○ Example PC — Disconnected',
    'Quit',
  ])
})

test('context menu depends on the clicked place', () => {
  const page = Object.fromEntries(
    captureMenus(true)('page', 'en').map((m) => [m.label, m.items!.map((i) => i.label)] as const),
  )
  expect(page, TABLE).toEqual({
    'Empty area': ['Back', 'Forward', 'Reload', 'Print…', 'Open Page in Default Browser', 'Copy Page URL', 'Inspect'],
    Link: ['Open Link in New Tab', 'Open Link in Default Browser', 'Copy Link Address', 'Inspect'],
    Image: ['Open Image in New Tab', 'Save Image', 'Copy Image', 'Copy Image Address', 'Inspect'],
    'Text field': ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Paste and Match Style', 'Select All', 'Inspect'],
    'Selected text': ['Copy', 'Search Google for “selected text”', 'Inspect'],
  })
})

test('capture includes the startup choice in the requested language for both menus', () => {
  const capture = captureMenus(false, (ko) => [{ label: ko ? '다른 컴퓨터에 연결…' : 'Connect to Another Computer…' }])
  expect(capture('app', 'en')[0]!.items!.map((item) => item.label)).toContain('Connect to Another Computer…')
  expect(capture('tray', 'ko').map((item) => item.label)).toContain('다른 컴퓨터에 연결…')
})

test('the app menu shows licenses only when the video tool notices ship with the app', () => {
  const resourcesPath = mkdtempSync(join(tmpdir(), 'video-menu-'))
  try {
    vi.stubGlobal('process', Object.create(process, { resourcesPath: { value: resourcesPath } }))
    const labels = () => captureMenus(false)('app', 'en')[0]!.items!.map((item) => item.label)
    expect(labels()).not.toContain('Show Video Tool Licenses')
    mkdirSync(join(resourcesPath, 'video'))
    writeFileSync(join(resourcesPath, 'video', 'THIRD_PARTY_LICENSES.txt'), 'Licenses')
    expect(labels().slice(0, 2)).toEqual(['About Pitter', 'Show Video Tool Licenses'])
  } finally {
    vi.unstubAllGlobals()
    rmSync(resourcesPath, { recursive: true, force: true })
  }
})
