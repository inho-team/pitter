import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { audit, collect, escapes } from './lint-type-escapes.mjs'

test('collect checks application and package code without reading throwaway probes', (t) => {
  const cwd = process.cwd()
  const root = mkdtempSync(join(tmpdir(), 'pitter-escapes-'))
  t.after(() => {
    process.chdir(cwd)
    rmSync(root, { recursive: true, force: true })
  })
  process.chdir(root)
  execFileSync('git', ['init', '-q'])
  for (const dir of ['apps', 'packages', 'spikes']) {
    mkdirSync(dir)
    writeFileSync(join(dir, 'example.ts'), 'const x = value as unknown as number')
  }
  assert.deepEqual(
    collect().map((entry) => entry.file),
    ['apps/example.ts', 'packages/example.ts'],
  )
})

test('detects multiline casts and directives but ignores examples', () => {
  const source = [
    'const example = "value as unknown as string"',
    '// @ts-ignore missing declaration',
    'import bundle from "./out.mjs"',
    'const result = (value as unknown) as',
    '  number',
  ].join('\n')
  assert.deepEqual(escapes('source.ts', source), [
    '(value as unknown) as number',
    '@ts-ignore import bundle from "./out.mjs"',
  ])
})
test('matches file, expression, multiplicity and reason', () => {
  const entry = { file: 'example.ts', expression: 'value as unknown as string', reason: 'test' }
  assert.deepEqual(audit([entry], [entry]), [])
  assert.equal(audit([entry, entry], [entry]).length, 1)
  assert.equal(audit([{ ...entry, file: 'other.ts' }], [entry]).length, 2)
  assert.equal(audit([], [entry]).length, 1)
  assert.throws(() => audit([entry], [{ ...entry, reason: ' ' }]))
})
