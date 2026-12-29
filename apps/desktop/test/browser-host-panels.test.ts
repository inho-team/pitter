import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { setup, site } from './host-fixture.js'
import { dialog, session, WebContentsView } from 'electron'
import { createExtensions, type Extensions } from '../src/extensions/index.js'
import type { ExtensionHost, ExtensionEngine } from '../src/extensions/types.js'

const files = fileURLToPath(new URL('./fixtures/', import.meta.url))
const bundle = (ext: Extensions) => ext.engine() as ExtensionEngine & { host: ExtensionHost; events: unknown[] }
const id = 'a'.repeat(32)

function extensionFixture() {
  const { dir, p } = setup('user')
  const screen = p.view.webContents
  const move = vi.fn(async (_profile: string, swap: () => Promise<void>) => swap())
  const start = () =>
    createExtensions({
      dir,
      home: dir,
      files,
      quiet: true,
      ko: () => false,
      window: () => undefined,
      move,
      labelOf: (x) => x,
      openTab: vi.fn(),
      closeTab: vi.fn(),
      showTab: vi.fn(),
      panels: vi.fn(),
      panelKeys: vi.fn(),
    })
  return { start, screen, dir, move }
}

test('enabling, restarting and disabling a profile persists only its own lists and rotates the partition', async () => {
  const { start, screen, dir, move } = extensionFixture()
  const first = start()
  const use = { do: 'use', profile: 'work', on: true }
  const request = { do: 'import', profile: 'work', source: 'chrome', from: 'empty' }
  await first.act(request, screen)
  expect(move).not.toHaveBeenCalled()
  await first.act({ ...request, from: 'work' }, screen)
  await first.act(use, screen)
  expect(move).toHaveBeenCalledTimes(1)
  const partition = first.partitionOf('work')
  expect(partition).toMatch(/^persist:pitter-browser-work-/)
  const { host } = bundle(first)
  for (const list of ['enabled', 'pinned'] as const) host.change(list, () => ({ work: [id], other: [id] }))
  expect(first.originsOf('work')).toEqual(['chrome-extension://' + id])
  await first.close()
  const second = start()
  expect(second.partitionOf('work')).toBe(partition)
  expect(await second.act({ do: 'list', profile: 'work' }, screen)).toEqual({ on: true, extensions: [{ id }] })
  expect(bundle(second).host.ids('pinned', 'other')).toEqual([])
  expect(bundle(second).host.ids('pinned', 'work')).toEqual([id])
  expect(await second.act({ ...use, on: false }, screen)).toEqual({ ok: true })
  expect(bundle(second).events).toContainEqual(['drop', 'work'])
  expect(JSON.parse(readFileSync(join(dir, 'browser-extensions.json'), 'utf8'))).toEqual({
    partitions: {},
    enabled: {},
    pinned: {},
  })
  await second.act(use, screen)
  expect(second.partitionOf('work')).not.toEqual(partition)
  await second.close()
  expect(bundle(second).events.at(-1)).toBe('close')
})

test.each(['remove', 'reload', 'review'])('legacy %s requires a single extension profile', async (op) => {
  const { start, screen } = extensionFixture()
  const ext = start()
  const act = (a: object) => ext.act(a, screen)
  const action = { do: op, id }
  expect(await act(action)).toEqual({ ok: false, why: 'no_profile' })
  expect(ext.engine()).toBeUndefined()
  expect(await act({ do: 'use', profile: 'work', on: true })).toEqual({ ok: true })
  expect(await act(action)).toEqual({ ok: true })
  const { events } = bundle(ext)
  expect(events.at(-1)).toEqual({ ...action, profile: 'work' })
  expect(await act({ do: 'use', profile: 'other', on: true })).toEqual({ ok: true })
  const count = events.length
  expect(await act(action)).toEqual({ ok: false, why: 'no_profile' })
  expect(await act({ ...action, profile: 'off' })).toMatchObject({ ok: false })
  expect(events).toHaveLength(count)
  expect(await act({ ...action, profile: 'other' })).toEqual({ ok: true })
  expect(events.at(-1)).toEqual({ ...action, profile: 'other' })
})

test('invalid profile paths cannot start extensions or trigger legacy actions', async () => {
  const {
    runtime: { ext },
    p,
  } = setup('user', files)
  for (const profile of ['../work', 'a\\b', '.', 'work/name', 'work name']) {
    for (const action of [
      { do: 'use', on: true },
      { do: 'remove', id },
    ])
      expect(await ext.act({ ...action, profile }, p.view.webContents)).toEqual({ ok: false, why: 'other' })
  }
  expect(ext.engine()).toBeUndefined()
})

test('lazy startup replays attached tabs and distinguishes a sleeping tab from a closed tab', async () => {
  const {
    runtime: { ext },
    p,
  } = setup('user', files)
  const contents = p.view.webContents
  const tab = { id: p.id, profile: 'work', url: site, title: 'Example' }
  ext.opened(tab.id, tab.profile, contents)
  ext.active(tab.id)
  ext.listed([tab, { ...tab, id: 'other', profile: 'private' }])
  expect(ext.engine()).toBeUndefined()
  await ext.ready('work')
  const { host, events } = bundle(ext)
  const partition = ext.partitionOf('work')
  expect(events).toEqual([
    'window',
    'start',
    ['opened', partition],
    ['attached', tab.id],
    ['active', tab.id],
    ['ready', partition],
  ])
  expect(host.pages()).toEqual([{ id: tab.id, contents }])
  ext.gone(tab.id)
  ext.napped(tab.id)
  expect(host.pages()).toEqual([])
  expect(host.tabs()).toEqual([tab])
  expect(events.at(-1)).toEqual(['napped', tab.id])
  ext.listed([])
  expect(events.slice(-2)).toEqual([['closed', partition, tab.id], 'tabs'])
  ext.expect(contents.session)
  expect(host.inside(contents)).toBe(true)
  vi.advanceTimersByTime(1001)
  expect(host.inside(contents)).toBe(false)
})

test('a panel keeps its view while hidden and closes when the extension removes it', async () => {
  const {
    runtime: { ext },
    api,
    win,
    events,
    p,
    show,
  } = setup('user', files)
  await ext.ready('work')
  const { host } = bundle(ext)
  host.openTab({ profile: 'work', url: site, active: false })
  expect(events.openTab).toHaveBeenCalledWith({ profile: 'work', url: site, background: true })
  expect(show).not.toHaveBeenCalled()
  host.openTab({ profile: 'work', url: site, active: true })
  expect(show).toHaveBeenCalledWith('opened')
  host.closeTab('opened')
  expect(events.closeTab).toHaveBeenCalledWith('opened')
  const panel = setup('user')
  vi.mocked(session.fromPartition).mockReturnValue(panel.p.view.webContents.session)
  vi.mocked(WebContentsView).mockImplementation(function () {
    return panel.p.view
  })
  const rect = { x: 10, y: 20, width: 120, height: 150 }
  api.place('panel:notes', rect)
  expect(session.fromPartition).toHaveBeenCalledWith(ext.partitionOf('work'))
  expect(host.inside(panel.p.view.webContents)).toBe(true)
  expect(host.inside(p.view.webContents)).toBe(false)
  api.place('panel:notes', { ...rect, width: 150 })
  expect(panel.view.setBounds).toHaveBeenCalledTimes(2)
  expect(win.contentView.addChildView).toHaveBeenCalledOnce()
  api.place('panel:notes', null)
  expect(win.contentView.removeChildView).toHaveBeenCalledWith(panel.view)
  expect(panel.wc.close).not.toHaveBeenCalled()
  api.place('panel:notes', rect)
  expect(WebContentsView).toHaveBeenCalledOnce()
  host.panels([])
  expect(panel.wc.close).toHaveBeenCalledOnce()
  expect(win.contentView.removeChildView).toHaveBeenCalledTimes(2)
})
test('an unpacked extension is forwarded only after a folder has been selected', async () => {
  const {
    runtime: { ext },
    p,
    dir,
  } = setup('user', files)
  const action = { do: 'unpacked', profile: 'work' }
  vi.mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: true, filePaths: [] })
    .mockResolvedValueOnce({ canceled: false, filePaths: [dir] })
  expect(await ext.act(action, p.view.webContents)).toEqual({ ok: false, why: 'cancelled' })
  await ext.act(action, p.view.webContents)
  expect(bundle(ext).events.at(-1)).toEqual({ do: 'folder', profile: 'work', path: dir })
})
