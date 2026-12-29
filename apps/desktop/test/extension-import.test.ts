import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { discover, importItems } from '../src/extensions/import.js'

test('discovery merges browser preferences and omits disabled, built-in and invalid entries', async () => {
  const home = mkdtempSync(join(tmpdir(), 'extension-import-'))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const root =
    process.platform === 'win32' ? 'AppData/Local/Google/Chrome/User Data' : 'Library/Application Support/Google/Chrome'
  const folder = join(home, root, 'Default')
  mkdirSync(folder, { recursive: true })
  const save = (file: string, settings: object) =>
    writeFileSync(join(folder, file), JSON.stringify({ extensions: { settings } }))
  const store = { location: 1, from_webstore: true, manifest: { name: 'Reader', manifest_version: 3 } }
  const reader = 'a'.repeat(32)
  const local = 'b'.repeat(32)
  const old = 'c'.repeat(32)
  const disabled = 'd'.repeat(32)
  save('Preferences', {
    [reader]: store,
    [local]: { location: 4 },
    [disabled]: store,
    ['e'.repeat(32)]: { ...store, disable_reasons: 1 },
    ['f'.repeat(32)]: { ...store, was_installed_by_default: true },
    invalid: store,
  })
  save('Secure Preferences', {
    [disabled]: { ...store, disable_reasons: [1] },
    [old]: { ...store, manifest: { name: 'Legacy', manifest_version: 2 } },
  })
  expect(await discover(home, 'chrome', 'Default')).toEqual([
    { id: reader, name: 'Reader', reason: '' },
    { id: local, name: local, reason: expect.stringContaining('Chrome Web Store') },
    { id: old, name: 'Legacy', reason: expect.stringContaining('Manifest V2') },
  ])
  expect(await discover(home, 'chrome', 'Missing')).toEqual([])
  await expect(discover(home, 'chrome', '../Default')).rejects.toThrow()
  await expect(discover(home, 'unknown', 'Default')).rejects.toThrow()
})

test('import skips existing and incompatible entries and continues after a failed install', async () => {
  const install = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true)
  const incompatible = { id: 'legacy', name: 'Legacy', reason: 'Unsupported' }
  const result = await importItems(
    [
      { id: 'added', name: 'Added', reason: '' },
      incompatible,
      { id: 'failed', name: 'Failed', reason: '' },
      { id: 'reader', name: 'Reader', reason: '' },
    ],
    (id) => id === 'added',
    install,
  )
  expect(install.mock.calls).toEqual([['failed'], ['reader']])
  expect(result).toEqual({
    ok: true,
    already: 1,
    installed: ['Reader'],
    skipped: [incompatible, { id: 'failed', name: 'Failed', reason: expect.stringContaining('Chrome Web Store') }],
  })
})
