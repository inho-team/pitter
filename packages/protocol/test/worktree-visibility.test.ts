import { expect, test } from 'vitest'
import { VisibilityEdit, VisibilityFields, VisibilityQuery } from '../src/worktree-visibility.js'

const source = { id: 'user-1', rootPath: '/tmp/project' }
const fields = { sources: [source], builtIn: { claude: 'hide' }, custom: { 'user-1': 'show' } }

test.each(['/', '/tmp/한글 경로', 'C:/repo', 'D:\\repo', '\\\\server\\share'])(
  'accepts absolute root %s',
  (rootPath) => {
    const value = { ...fields, sources: [{ ...source, rootPath }] }
    expect(VisibilityFields.parse(value)).toEqual(value)
  },
)

test.each([
  '',
  'repo',
  './repo',
  'C:relative',
  ' /tmp',
  '/tmp ',
  '/tmp\rlog',
  '/tmp\nlog',
  '/tmp\0log',
  '/' + 'a'.repeat(4096),
])('rejects invalid root %j', (rootPath) => {
  expect(VisibilityFields.safeParse({ ...fields, sources: [{ ...source, rootPath }] }).success).toBe(false)
})

test.each(['', '__proto__', 'constructor', 'valueOf', 'a.b', 'a/b', 'x'.repeat(129)])(
  'rejects reserved or invalid source %s',
  (id) => {
    expect(VisibilityFields.safeParse({ ...fields, sources: [{ ...source, id }] }).success).toBe(false)
    expect(VisibilityFields.safeParse({ ...fields, custom: { [id]: 'hide' } }).success).toBe(false)
  },
)

test('limits sources and custom rules independently', () => {
  const sources = Array.from({ length: 33 }, (_, i) => ({ ...source, id: 'id' + i }))
  const rules = (size: number) => Object.fromEntries(sources.slice(0, size).map((s) => [s.id, 'show']))
  expect(VisibilityFields.safeParse({ ...fields, sources: sources.slice(0, 32), custom: rules(32) }).success).toBe(true)
  expect(VisibilityFields.safeParse({ ...fields, sources }).success).toBe(false)
  expect(VisibilityFields.safeParse({ ...fields, custom: rules(33) }).success).toBe(false)
})

test('requires an exact revision and rejects extra edit fields', () => {
  const edit = { fields, revision: 'a'.repeat(64) }
  expect(VisibilityEdit.parse(edit)).toEqual(edit)
  for (const revision of [undefined, 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)])
    expect(VisibilityEdit.safeParse({ ...edit, revision }).success).toBe(false)
  expect(VisibilityEdit.safeParse({ ...edit, force: true }).success).toBe(false)
  expect(VisibilityQuery.safeParse({ id: 'x'.repeat(512) }).success).toBe(true)
  expect(VisibilityQuery.safeParse({ id: 'x'.repeat(513) }).success).toBe(false)
})
