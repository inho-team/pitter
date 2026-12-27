import assert from 'node:assert/strict'
import test from 'node:test'
import {
  budgetErrors,
  classifyLimit,
  approvedRaise,
  compareLimits,
  measurements,
  comparisonBase,
} from './lint-limit-rules.mjs'

test('tracks diagnostic values in source order, including repeated anonymous functions', () => {
  const diagnostic = (code, message, offset) => ({
    code: 'eslint(' + code + ')',
    filename: 'a\\b.ts',
    message,
    labels: [{ span: { offset } }],
  })
  const result = measurements([
    diagnostic('complexity', 'function has a complexity of 34. Maximum allowed is 20.', 42),
    diagnostic('max-lines', 'File has too many lines (501).', 0),
    diagnostic('complexity', 'function has a complexity of 22. Maximum allowed is 20.', 6),
    diagnostic('max-lines-per-function', 'The function `run` has too many lines (244). Maximum allowed is 200.', 4),
  ])
  assert.deepEqual(result, [
    { key: 'a/b.ts complexity function', ceiling: 22 },
    { key: 'a/b.ts complexity function', ceiling: 34 },
    { key: 'a/b.ts max-lines', ceiling: 501 },
    { key: 'a/b.ts max-lines-per-function The function `run`', ceiling: 244 },
  ])
  assert.throws(() => measurements([diagnostic('complexity', 'unknown format', 1)]))
})

test('blocks growth and new violations, and reports obsolete entries', () => {
  const limit = (ceiling) => ({ key: 'a.ts complexity function', ceiling })
  const known = [limit(34), limit(22)]
  assert.deepEqual(compareLimits(known, [limit(32)]), { errors: [], left: [limit(22)] })
  assert.deepEqual(compareLimits(known, [limit(34), limit(23)]).errors, [
    'a.ts complexity function: ceiling 22 → 23 (+1)',
  ])
  assert.equal(compareLimits(known, [...known, limit(23)], () => true).errors.length, 1)
  assert.throws(() => compareLimits([limit(null)], [limit(30)]))
})

test('only an explicit key and nonempty reason permit a raise', () => {
  const key = 'a.ts max-lines'
  assert.equal(approvedRaise(null, key), false)
  assert.equal(approvedRaise('--raise a.ts max-lines:   ', key), false)
  assert.equal(approvedRaise('--raise b.ts max-lines: explain', key), false)
  assert.equal(approvedRaise('Summary\r\n--raise a.ts max-lines: temporary migration\r\n', key), true)
})

test('checks the actual base parent even when the pull request event is stale', () => {
  const pr = { number: 328, base: { sha: 'older' } }
  assert.equal(comparisonBase(pr, 'refs/pull/328/merge'), 'HEAD^1')
  assert.equal(comparisonBase(pr, 'refs/pull/328/head'), 'older')
  assert.equal(comparisonBase(pr, undefined), 'older')
})

test('separate budgets count repeated entries and reject misleading kinds', () => {
  const prod = { key: 'apps/web/src/main.ts max-lines', ceiling: 501 }
  const suite = classifyLimit({ ...prod, key: 'packages/server/test/a.ts max-lines' })
  const fixture = classifyLimit({ ...prod, key: 'apps/web/e2e/a.ts max-lines' })
  const script = classifyLimit({ ...prod, key: 'apps/mobile/scripts/fake.mts max-lines' })
  assert.equal(suite.kind, 'test')
  assert.equal(fixture.kind, 'test')
  assert.equal(script.kind, 'script')
  const full = [...Array(171).fill(prod), ...Array(25).fill(suite), script]
  assert.deepEqual(budgetErrors(full), [])
  assert.match(budgetErrors([...full, prod])[0], /172 > 171/)
  assert.match(budgetErrors([...full, fixture])[0], /27 > 26/)
  assert.match(budgetErrors([{ ...prod, kind: 'test' }])[0], /Incorrect/)
})

test('each approved raise needs a separate removed exception', () => {
  const base = ['a', 'b', 'c'].map((key) => ({ key, ceiling: 20 }))
  const raised = base.map((row) => ({ ...row, ceiling: 21 }))
  assert.deepEqual(compareLimits(base, raised.slice(0, 1), () => true).errors, [])
  assert.match(compareLimits(base, raised.slice(0, 2), () => true).errors[0], /Remove at least one/)
})
