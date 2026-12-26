import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, cpSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, test, onTestFinished } from 'vitest'
const root = fileURLToPath(new URL('../../../', import.meta.url))
test('all external actions are pinned with their release version', () => {
  const dir = join(root, '.github/workflows')
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    for (const [, use] of readFileSync(join(dir, file), 'utf8').matchAll(/^\s*(?:- )?uses:\s*(.+)$/gm)) {
      if (!use!.startsWith('./')) expect(use).toMatch(/^[\w./-]+@[a-f0-9]{40} # v\d+\.\d+\.\d+$/)
    }
  }
})
test('synchronizes all versions and refuses stale metadata or a different tag', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'pitter-version-'))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [join(root, 'scripts/release-version.mjs'), ...args], { cwd, stdio: 'pipe' })
  for (const file of ['README.md', 'apps/desktop/package.json', 'apps/mobile/app.json'])
    cpSync(join(root, file), join(cwd, file))
  writeFileSync(
    join(cwd, 'version.json'),
    JSON.stringify({ version: '8.1.2', versionCode: 41, releaseDate: '2026-12-27' }),
  )
  expect(() => run('check')).toThrow()
  run('sync')
  run('check')
  expect(() => run('check', 'v8.1.3')).toThrow(/tag mismatch/)
  expect(JSON.parse(readFileSync(join(cwd, 'apps/mobile/app.json'), 'utf8')).expo.android.versionCode).toBe(41)
  expect(JSON.parse(readFileSync(join(cwd, 'apps/desktop/package.json'), 'utf8')).version).toBe('8.1.2')
  expect(readFileSync(join(cwd, 'README.md'), 'utf8')).toContain('/download/v8.1.2/SHA256SUMS')
  writeFileSync(
    join(cwd, 'version.json'),
    JSON.stringify({ version: '9007199254740992.1.2', versionCode: 42, releaseDate: '2026-12-27' }),
  )
  expect(() => run('sync')).toThrow(/Invalid version/)
})
