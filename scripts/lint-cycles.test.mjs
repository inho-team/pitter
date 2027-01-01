import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('detects a type-only cycle through a .js import of a TSX test helper and workspace config', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'pitter-cycles-'))
  t.after(() => dir.remove())
  const cwd = dir.path
  mkdirSync(join(cwd, 'packages'))
  const app = join(cwd, 'apps', 'desktop')
  for (const sub of ['src', 'test', 'scripts', 'conformance']) mkdirSync(join(app, sub), { recursive: true })
  writeFileSync(join(app, 'package.json'), '{}')
  writeFileSync(join(app, 'src', 'main.ts'), 'export {}')
  writeFileSync(join(app, 'app.config.ts'), "export type { Fixture } from './test/helper.js'")
  writeFileSync(join(app, 'test', 'helper.tsx'), "export type { Fixture } from '../scripts/setup.js'")
  writeFileSync(join(app, 'scripts', 'setup.ts'), "export type { Fixture } from '../conformance/fixture.js'")
  const fixture = join(app, 'conformance', 'fixture.ts')
  const script = join(import.meta.dirname, 'lint-cycles.mjs')
  const run = () => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' })
  writeFileSync(fixture, 'export type Fixture = string')
  const clean = run()
  assert.equal(clean.status, 0, clean.stderr)
  writeFileSync(fixture, "export type { Fixture } from '../app.config.js'")
  const cycle = run()
  assert.equal(cycle.status, 1, cycle.stderr)
  assert.match(cycle.stderr, /helper\.tsx/)
  assert.match(cycle.stderr, /app\.config\.ts/)
})
