import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, onTestFinished } from 'vitest'
import { legacyEntries, stage, extensionId, syncStorage } from '../src/extensions/migration.js'
import { manifestAt, type Profile } from '../src/extensions/model.js'

test('an upgrade keeps the original extension origin and profile data without loading old generated scripts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'extension-upgrade-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'browser-extensions')
  const path = join(dir, 'source')
  const saved = join(root, 'unpacked', 'prepared')
  const sync = join(root, 'sync-storage', 'work')
  const storagePath = join(dir, 'partition')
  for (const d of [path, saved, sync, storagePath]) mkdirSync(d, { recursive: true })
  const p = { id: 'work', partition: 'persist:pitter-browser-work-1', ses: { storagePath } } as Profile
  const key = Buffer.from('fixture')
  const id = extensionId(key)
  const manifest = {
    manifest_version: 3,
    name: 'Test',
    version: '1',
    permissions: ['storage', 'sidePanel', 'contextMenus'],
    options_page: 'options.html',
  }
  writeFileSync(join(path, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(saved, 'manifest.json'), JSON.stringify({ ...manifest, key: key.toString('base64') }))
  writeFileSync(join(saved, 'generated.js'), 'throw Error()')
  const records = [
    { id, path, source: 'unpacked', ...manifest, optionsPage: manifest.options_page },
    { id: 'b'.repeat(32), source: 'webstore', ...manifest },
  ]
  writeFileSync(join(root, 'installed.json'), JSON.stringify(records))
  const state = {
    openSidePanelOnActionClick: true,
    contextMenus: [
      { id: 'm', title: 'Saved', contexts: ['action'] },
      { id: 'other', title: 'Hidden', visible: false },
    ],
  }
  writeFileSync(join(root, 'profile-state.json'), JSON.stringify({ work: { [id]: state } }))
  writeFileSync(join(sync, id + '.json'), JSON.stringify({ only: 'work' }))
  const [e] = legacyEntries(p, dir, [id])
  expect(e?.info).toMatchObject({ id, hasOptionsPage: true })
  expect(e?.side).toBe(true)
  expect([...e!.menus.values()]).toMatchObject([{ key: 'm', title: 'Saved', contexts: ['action'] }])
  expect(legacyEntries({ ...p, id: 'other' }, dir, [])).toEqual([])
  expect(legacyEntries({ ...p, partition: 'new' }, dir, [id])).toEqual([])
  const selected = await stage(p, e!)
  expect(manifestAt(selected).key).toBe(key.toString('base64'))
  expect(existsSync(join(selected, 'generated.js'))).toBe(false)
  expect(manifestAt(path)).toEqual(manifest)
  expect(syncStorage(p, e!, 'sync.get', null)).toEqual({ only: 'work' })
  syncStorage(p, e!, 'sync.set', { only: 'updated' })
  expect(syncStorage(p, e!, 'sync.get', 'only')).toEqual({ only: 'updated' })
  expect(JSON.parse(readFileSync(join(sync, id + '.json'), 'utf8'))).toEqual({ only: 'work' })
  const store = legacyEntries(p, dir, ['b'.repeat(32)]).find((e) => e.info.source === 'webstore')
  expect(store?.info.enabled).toBe(false)
  await expect(stage(p, store!)).rejects.toThrow()
})
