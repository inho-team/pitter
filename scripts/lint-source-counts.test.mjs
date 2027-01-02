import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { audit, check, count, ratchet, scan } from './lint-source-counts.mjs'

const env = (text, file = 'packages/a/src/b.ts') => count(file, text).env
const sql = (text) => count('packages/a/src/b.ts', text).sql

test('counts every way to reach process.env', () => {
  for (const text of [
    'const a = process.env.A',
    "const a = process.env['A']",
    "const a = process['env'].A",
    'const a = globalThis.process.env.A',
    'const a = { ...process.env }',
    'function f(base = process.env) {}',
    'const { A } = process.env',
    'const { env } = process',
    'const { env: all } = process',
    "import { env } from 'node:process'",
    "import { env as all } from 'process'",
  ])
    assert.equal(env(text), 1, text)
  assert.equal(env('process.env.A ?? process.env.B'), 2)
})

test('ignores comments, strings, other env objects and the env.ts of a package', () => {
  for (const text of [
    '// process.env.A',
    "const a = 'process.env.A'",
    'const a = import.meta.env.DEV',
    'const a = env.A',
    'const { env } = options',
    'const { platform } = process',
    "import { env } from './env.js'",
  ])
    assert.equal(env(text), 0, text)
  assert.equal(env('process.env.A', 'packages/a/src/env.ts'), 0)
  assert.equal(env('process.env.A', 'packages/a/src/deep/env.ts'), 1)
})

test('counts values written into SQL, whether passed directly or kept in a variable first', () => {
  assert.equal(sql('db.prepare(`SELECT a FROM ${table}`)'), 1)
  assert.equal(sql('const q = `\n  INSERT INTO ${table}(id) VALUES (${id})`'), 2)
  assert.equal(sql('db.exec(`DELETE FROM ${table} WHERE id=?`)'), 1)
  assert.equal(sql('db.exec(`PRAGMA user_version = ${n}`)'), 1)
  assert.equal(sql('db.exec(`CREATE TABLE ${table} (id)`)'), 1)
  assert.equal(sql("db.prepare('SELECT a FROM ' + table + ' WHERE id=?')"), 1)
  assert.equal(sql('db.prepare(`SELECT ${a} FROM t` + ` WHERE ${b}`)'), 2)
})

test('ignores SQL without values, names through identifier and ordinary text', () => {
  assert.equal(sql('db.prepare(`SELECT a FROM t WHERE id=?`)'), 0)
  assert.equal(sql("db.prepare('SELECT a ' + 'FROM t')"), 0)
  assert.equal(sql('db.prepare(`SELECT a FROM ${identifier(name, tables)}`)'), 0)
  assert.equal(sql('const a = `Update ${name} now`'), 0)
  assert.equal(sql('const a = `DELETE ${url}`'), 0)
  assert.equal(sql("const a = name + ' SELECT '"), 0)
})

test('a count may shrink but never grow, and --ratchet never raises one', () => {
  const baseline = { env: { 'a.ts': 2, 'gone.ts': 1 }, sql: {} }
  assert.deepEqual(audit(baseline, baseline), [])
  const more = { env: { 'a.ts': 3, 'new.ts': 1 }, sql: { 'b.ts': 1 } }
  const errors = audit(more, baseline)
  assert.equal(errors.length, 4)
  assert.match(errors[0], /^a\.ts: 3 env uses, 2 allowed\. Read it in the package's src\/env\.ts/)
  assert.match(errors[2], /^gone\.ts: now 0 of 1 env uses\. Run .*--ratchet/)
  assert.match(errors[3], /^b\.ts: 1 sql uses, 0 allowed\. Bind the value/)
  assert.deepEqual(ratchet(more, baseline), { env: { 'a.ts': 2 }, sql: {} })
  assert.deepEqual(ratchet({ env: { 'a.ts': 1 }, sql: {} }, baseline), { env: { 'a.ts': 1 }, sql: {} })
})

test('scan reads the sources of apps and packages and skips tests and declarations', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pitter-source-counts-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const file of [
    'apps/one/src/deep/run.cjs',
    'apps/one/scripts/build.mjs',
    'apps/one/src/run.test.ts',
    'packages/two/src/env.ts',
    'packages/two/src/test/helper.ts',
    'packages/two/src/types.d.ts',
    'packages/two/src/view.tsx',
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), 'f(process.env.A)\n')
  }
  assert.deepEqual(scan(root), { env: { 'apps/one/src/deep/run.cjs': 1, 'packages/two/src/view.tsx': 1 }, sql: {} })
})

// CI runs this file, so the counts are enforced there too.
test('the repository matches its counts', () => {
  const { counts, errors } = check()
  assert.deepEqual(errors, [])
  assert.ok(Object.keys(counts.env).length && Object.keys(counts.sql).length)
})
