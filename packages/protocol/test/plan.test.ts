import { expect, test } from 'vitest'
import { parsePlan } from '../src/index.js'
const source = `# Fix
- Goal: improve tests
- Scope: src/, test.ts
- User: keep the API
- Checks: \`pnpm test\`

## TODOs
- [ ] 2. Test — test.ts must pass (depends: 1)
- [ ] 1. Fix — src/a.ts must compile
  - [ ] nested criterion`
test('orders only top-level units and keeps nested evidence', () => {
  const p = parsePlan(source)
  expect(p.steps.map((s) => s.id)).toEqual([1, 2])
  expect(p.steps[0]?.criteria).toContain('nested criterion')
  expect(p.checks).toEqual(['pnpm test'])
})
test.each([
  ['src/a.ts', 'other/a.ts'],
  ['src/a.ts', 'src/../outside.ts'],
  ['1. Fix', '2. Fix'],
  ['must compile', 'must compile (depends: 2)'],
  ['(depends: 1)', '(depends: 8)'],
  ['test.ts must pass', ''],
  ['- [ ] 1.', '- [ ] bad.'],
])('rejects invalid step %s -> %s', (a, b) => {
  expect(() => parsePlan(source.replace(a, b))).toThrow()
})

test('accepts Korean headers and dependencies', () => {
  const p = parsePlan(
    source
      .replace('Goal', '목표')
      .replace('Scope', '범위')
      .replace('User', '사용자가 정한 것')
      .replace('Checks', '검사 명령')
      .replace('depends', '의존'),
  )
  expect(p.steps.map((s) => s.id)).toEqual([1, 2])
})
