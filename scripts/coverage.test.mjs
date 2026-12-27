import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('report checks all nine line floors and writes every row even on failure', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'coverage-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const summary = join(cwd, 'summary.md')
  const dirs = [
    'packages/protocol',
    'packages/scene',
    'apps/mobile',
    'packages/server',
    'packages/daemon',
    'packages/cli',
    'packages/browser',
    'apps/web',
    'apps/desktop',
  ]
  function fixture(dir, pct) {
    const total = { lines: { pct }, branches: { pct: 20 }, functions: { pct: 30 }, statements: { pct: 40 } }
    writeFileSync(join(cwd, dir, 'coverage/coverage-summary.json'), JSON.stringify({ total }))
  }
  for (const dir of dirs) {
    for (const name of ['src', 'test', 'coverage']) mkdirSync(join(cwd, dir, name), { recursive: true })
    writeFileSync(join(cwd, dir, 'src/main.ts'), 'main')
    writeFileSync(join(cwd, dir, 'test/main.ts'), 'test')
    fixture(dir, 100)
  }
  mkdirSync(join(cwd, 'apps/mobile/app'))
  writeFileSync(join(cwd, 'apps/mobile/app/index.tsx'), 'screen')
  const report = () =>
    spawnSync(process.execPath, [fileURLToPath(new URL('./coverage.mjs', import.meta.url)), '--report-only'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
    })
  const pass = report()
  assert.equal(pass.status, 0, pass.stderr)
  assert.match(pass.stdout, /apps\/mobile .*33\.33%/)
  writeFileSync(summary, '')
  for (const dir of dirs) fixture(dir, 0)
  const fail = report()
  assert.equal(fail.status, 1)
  const table = readFileSync(summary, 'utf8')
  for (const dir of dirs) {
    assert.ok(fail.stderr.includes(dir + ' line coverage is below '))
    assert.ok(table.includes('| ' + dir + ' | 0% | 20% | 30% | 40% |'))
  }
})
