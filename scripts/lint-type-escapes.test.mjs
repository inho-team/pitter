import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audit, escapes } from './lint-type-escapes.mjs'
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
