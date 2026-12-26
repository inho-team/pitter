import { mkdtempSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { test, expect, onTestFinished } from 'vitest'
import { verifiedRelease } from '../src/desktop-options.js'
const name = 'pitter-mac-arm64.dmg'
const digest = (data: string) => 'sha256:' + createHash('sha256').update(data).digest('hex')
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'pitter-history-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const receipt = join(root, 'verified-release.txt')
  const history = () => verifiedRelease(receipt, root)
  function save(version: string) {
    const path = join(mkdtempSync(join(root, 'pitter-' + version + '-')), name)
    writeFileSync(path, version)
    return { version, path, digest: digest(version) }
  }
  return { save, history, receipt, root }
}
test('retains the installed release across skipped builds and cleans only the superseded installer', async () => {
  const { save, history, receipt } = setup()
  const a = save('1.0.0'),
    b = save('1.1.0'),
    c = save('1.2.0')
  writeFileSync(receipt, a.digest + '\n' + a.path)
  await history().remember(b.digest, b.path, '1.0.0')
  await history().remember(c.digest, c.path, '1.0.0')
  expect(existsSync(dirname(b.path))).toBe(false)
  expect(history().previous('1.2.0', [name])).toMatchObject(a)
  expect(history().previous('1.0.0', [name])).toBeUndefined()
  expect(history().previous('1.2.0', ['pitter-win-x64.exe'])).toBeUndefined()
  expect(history().saved(c.digest)).toBe(c.path)
  expect(JSON.parse(readFileSync(receipt, 'utf8'))).toHaveLength(2)
})
test('cleanup never follows symlinks, deletes other files or removes a modified installer', async () => {
  const { save, history, root } = setup()
  const a = save('1.0.0'),
    b = save('1.1.0'),
    c = save('1.2.0'),
    d = save('1.3.0'),
    e = save('1.4.0')
  const userFile = join(dirname(a.path), 'mine')
  writeFileSync(userFile, 'keep')
  await history().remember(a.digest, a.path, '1.0.0')
  await history().remember(b.digest, b.path, '1.0.0')
  await history().remember(c.digest, c.path, '1.1.0')
  expect(existsSync(a.path)).toBe(false)
  expect(readFileSync(userFile, 'utf8')).toBe('keep')
  writeFileSync(b.path, 'changed')
  await history().remember(d.digest, d.path, '1.2.0')
  expect(existsSync(b.path)).toBe(true)
  const target = join(root, 'mine')
  writeFileSync(target, '1.2.0')
  rmSync(c.path)
  symlinkSync(target, c.path)
  await history().remember(e.digest, e.path, '1.3.0')
  expect(existsSync(c.path)).toBe(true)
  expect(existsSync(target)).toBe(true)
})

test('does not trust a writable or redirected rollback receipt', async () => {
  const { receipt, history, save, root } = setup()
  const a = save('1.0.0')
  await history().remember(a.digest, a.path, '1.0.0')
  const { chmodSync, statSync, renameSync } = await import('node:fs')
  if (process.platform !== 'win32') {
    expect(statSync(receipt).mode & 0o777).toBe(0o600)
    chmodSync(receipt, 0o666)
    expect(history().previous('1.1.0', [name])).toBeUndefined()
    chmodSync(receipt, 0o600)
  }
  const target = join(root, 'redirect')
  renameSync(receipt, target)
  symlinkSync(target, receipt)
  expect(history().previous('1.1.0', [name])).toBeUndefined()
})
