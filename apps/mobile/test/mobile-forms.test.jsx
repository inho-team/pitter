// @vitest-environment jsdom
import React, { act } from 'react'
import { expect, test, vi } from 'vitest'
import { advance, Box, button, click, content, Empty, input, render, route, router, type } from './native'
import { connection } from './chat-native'
import { hosts, members, teams, trees } from './fixture'

const files = {
  list: async () => [{ name: 'original.txt' }],
  find: async () => ({ files: [{ path: 'by-name.txt' }] }),
  search: async () => ({
    files: [{ path: 'by-text.txt', matches: [{ line: 7, before: '', match: 'needle', after: '' }] }],
    truncated: true,
  }),
}
vi.mock('../src/ui/use-files', () => ({
  useFiles: () => files,
  fileProblem: vi.fn(),
  useTextFile: () => ({ doc: { state: 'ready', lines: ['first', 'second'], more: false } }),
}))
vi.mock('../src/ui/use-git', () => ({ useGit: () => undefined }))
vi.mock('../src/ui/icons', () => ({ Icon: Empty }))

test('changing search mode hides stale results and clearing the query restores the directory', async () => {
  const { default: Files } = await import('../app/files/[host]/[id]')
  route.params = { host: 'pc', id: 'tree' }
  await render(<Files />)
  await type('files.find', 'needle')
  await advance(300)
  expect(content()).toContain('by-name.txt')
  await click('files.byText')
  expect(content()).not.toContain('by-name.txt')
  await advance(300)
  expect(content()).toContain('by-text.txt')
  expect(content()).toContain('files.more')
  expect(button('file.line 7, needle')).toBeDefined()
  await type('files.find', '')
  expect(content()).toContain('original.txt')
  expect(content()).not.toContain('files.more')
})

test('cancelling bot removal restores the unsaved form and its validation', async () => {
  const { default: Bot } = await import('../app/bot/[id]')
  connection.lists = { ...connection.lists, teams: { members, teams } }
  route.params = { id: members[0].id }
  await render(<Bot />)
  expect(content()).not.toMatch(/bot\.(instructions|model|traits|effort|rules)/)
  await type('bot.role', 'updated role')
  await type('bot.name', '')
  await click('bot.removeBot')
  expect(content()).toContain('bot.removeBody')
  await click('changes.cancel')
  expect(input('bot.role').value).toBe('updated role')
  expect(button('bot.save').disabled).toBe(true)
  await type('bot.name', 'Renamed')
  expect(button('bot.save').disabled).toBe(false)
})

vi.mock('expo', () => ({}))
vi.mock('expo-video', () => ({}))
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn(async () => {}) }))
vi.mock('react-native-webview', () => ({}))
vi.mock('../src/ui/share-file', () => ({ useShare: () => ({}) }))
vi.mock('../src/ui/markdown', () => ({ Markdown: Empty }))
vi.mock('../src/ui/code-view', () => ({ CodeView: Empty, lineHeightOf: () => 16 }))
vi.mock('../src/state/device-prefs', () => ({
  codeFont: () => 13,
  codeWrap: () => false,
  saveCodeFont: vi.fn(),
  saveCodeWrap: vi.fn(),
}))

test('a line opened from search offers copy until the selection is cleared', async () => {
  const { default: File } = await import('../app/file/[host]/[id]')
  const clipboard = await import('expo-clipboard')
  route.params = { host: 'pc', id: 'tree', path: 'a.txt', line: '2' }
  await render(<File />)
  expect(content()).toContain('file.pickedOne')
  await click('file.copy')
  expect(clipboard.setStringAsync).toHaveBeenCalledWith('second')
  expect(content()).toContain('file.copied')
  await click('file.unpick')
  expect(content()).not.toContain('file.copied')
  expect(content()).toContain('file.toChat')
})

test('a file keeps one action in the bar and puts editing, sharing and view options in a sheet', async () => {
  const { default: File } = await import('../app/file/[host]/[id]')
  const prefs = await import('../src/state/device-prefs')
  route.params = { host: 'pc', id: 'tree', path: 'a.md' }
  await render(<File />)
  for (const key of ['edit.resume', 'file.share', 'file.pretty', 'term.size']) expect(content()).not.toContain(key)
  await click('file.menu')
  for (const key of ['edit.resume', 'file.share', 'file.wrap']) expect(content()).toContain(key)
  await click('14')
  expect(prefs.saveCodeFont).toHaveBeenCalledWith(14)
  await click('file.wrap')
  expect(prefs.saveCodeWrap).toHaveBeenCalledWith(true)
  await click('file.pretty')
  expect(content()).not.toContain('edit.resume')
  await click('file.menu')
  expect(content()).toContain('file.source')
  expect(content()).not.toContain('term.size')
})

test('new task permission changes require confirmation before full access is selected', async () => {
  const { default: New } = await import('../app/new')
  route.params = { host: 'pc', worktree: 'main' }
  connection.lists = { ...connection.lists, hosts, trees: { pc: { repos: trees.pc } }, available: { pc: ['codex'] } }
  const previous = connection.live
  connection.live = { ...previous, startOptions: async () => ({ models: [], permissionModes: ['full-access'] }) }
  try {
    await render(<New />)
    await click('new.who, new.pick')
    await click('new.noBot Codex')
    await click('options.permission, new.ownMode')
    await click('perm.full-access')
    expect(content()).toContain('new.fullAccess')
    await click('perm.cancel')
    expect(content()).not.toContain('new.fullAccess')
    await click('perm.full-access')
    await click('perm.allow')
    expect(button('options.permission, perm.full-access')).toBeDefined()
  } finally {
    connection.live = previous
  }
})

test('admin lock removes device details and returns to the PIN form', async () => {
  const api = await import('../src/connection/api')
  const { unlock } = await import('../src/state/admin')
  const admin = {
    status: async () => ({ pinSet: true, pinLocked: false, triesLeft: 5 }),
    devices: vi.fn(async () => [{ id: 'phone', name: 'Test phone' }]),
    remote: async () => ({ enabled: true, tailscale: 'on' }),
    lock: vi.fn(async () => {}),
  }
  vi.spyOn(api, 'admin').mockReturnValue(admin)
  vi.doMock('../src/ui/app-lock', () => ({ LockedDoor: Box }))
  const { default: Admin } = await import('../app/admin')
  const previous = connection.live
  const followers = new Set()
  connection.live = {
    ...previous,
    join(follower) {
      followers.add(follower)
      return () => followers.delete(follower)
    },
  }
  unlock.put({ token: 'unit', expiresAt: Date.now() + 60000 })
  try {
    await render(<Admin />)
    expect(content()).toContain('Test phone')
    admin.devices.mockResolvedValueOnce([{ id: 'tablet', name: 'Test tablet' }])
    await act(async () => {
      for (const follower of followers) follower.receive({ v: 1, type: 'devices.changed', devices: [] })
    })
    expect(content()).toContain('Test tablet')
    expect(content()).not.toContain('Test phone')
    await click('admin.lock')
    expect(admin.lock).toHaveBeenCalledOnce()
    expect(content()).not.toContain('Test tablet')
    expect(input('admin.pin').value).toBe('')
    await render(null)
    expect(followers.size).toBe(0)
  } finally {
    connection.live = previous
    unlock.clear()
  }
})

test('the admin screen says where to set a PIN and why a code cannot be made', async () => {
  const api = await import('../src/connection/api')
  const { unlock } = await import('../src/state/admin')
  const admin = {
    status: async () => ({ pinSet: false, pinLocked: false, triesLeft: 5 }),
    devices: async () => [],
    remote: async () => ({ enabled: false, tailscale: 'on' }),
  }
  vi.spyOn(api, 'admin').mockReturnValue(admin)
  vi.doMock('../src/ui/app-lock', () => ({ LockedDoor: Box }))
  const { default: Admin } = await import('../app/admin')
  const previous = connection.live
  connection.live = { ...previous, join: () => () => {} }
  try {
    await render(<Admin />)
    expect(content()).not.toContain('admin.pinStep1')
    await click('admin.pinGuide')
    for (const n of [1, 2, 3]) expect(content()).toContain(`${n}. admin.pinStep${n}`)
    await render(null)
    unlock.put({ token: 'unit', expiresAt: Date.now() + 60000 })
    await render(<Admin />)
    expect(button('admin.makeCode').disabled).toBe(true)
    expect(content()).toContain('admin.remoteFirst')
    expect(content()).not.toContain('admin.addHelp')
  } finally {
    connection.live = previous
    unlock.clear()
  }
})

vi.mock('expo-status-bar', () => ({ StatusBar: Empty }))
vi.mock('expo-updates', () => ({ useUpdates: () => ({ isUpdatePending: false }) }))
vi.mock('react-native-svg', () => ({ SvgXml: Empty }))
vi.mock('../src/updates', () => ({ applyUpdate: vi.fn() }))

test('screen keeps the pressable title, navigation and footer in order', async () => {
  vi.doMock('../src/ui/columns', () => ({
    useSide: () => false,
    useColumns: () => 'one',
    useFirst: () => false,
    useWindowInsets: () => ({ top: 0 }),
    useStripHeight: () => 0,
  }))
  const { Screen, Button } = await vi.importActual('../src/ui/parts')
  const onTitle = vi.fn()
  await render(
    <Screen fill back title="File" subtitle="main" onTitle={onTitle} footer={<Button label="Save" onPress={vi.fn()} />}>
      Body
    </Screen>,
  )
  expect(
    Array.from(document.querySelectorAll('button'), (node) => node.getAttribute('aria-label') ?? node.textContent),
  ).toEqual(['common.back', 'File, main', 'Save'])
  expect(content()).toContain('FilemainBodySave')
  await click('File, main')
  expect(onTitle).toHaveBeenCalledOnce()
  await click('common.back')
  expect(router.back).toHaveBeenCalledOnce()
  router.canGoBack.mockReturnValueOnce(false)
  await click('common.back')
  expect(router.replace).toHaveBeenCalledWith('/(tabs)')
  connection.session = { kind: 'unpaired' }
  await render(
    <Screen sheet fill title="Privacy">
      Body
    </Screen>,
  )
  router.canGoBack.mockReturnValueOnce(false)
  await click('common.close')
  expect(router.replace).toHaveBeenLastCalledWith('/connect')
  await click('common.close')
  expect(router.back).toHaveBeenCalledTimes(2)
})

test.each([
  ['diff', () => import('../app/diff/[host]/[id]'), '/changes/[host]/[id]'],
  ['edit', () => import('../app/edit/[host]/[id]'), '/files/[host]/[id]'],
  ['file', () => import('../app/file/[host]/[id]'), '/files/[host]/[id]'],
  ['server-edit', () => import('../app/server-edit/[id]'), '/server-files/[id]'],
])('%s without a file path lets the reader choose a file', async (name, load, pathname) => {
  const { default: Page } = await load()
  const params = name === 'server-edit' ? { id: 'server' } : { host: 'pc', id: 'tree' }
  route.params = params
  await render(<Page />)
  expect(content()).toContain('files.missingPath')
  await click(name === 'diff' ? 'detail.changes' : 'files.open')
  expect(router.replace).toHaveBeenCalledWith({ pathname, params })
})
