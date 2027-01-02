import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

test('every style rule that keeps Korean words whole also lets a longer word wrap', () => {
  const src = join(import.meta.dirname, '../src')
  const rules = globSync('**/*.css', { cwd: src }).flatMap((file) =>
    [...readFileSync(join(src, file), 'utf8').matchAll(/([^{}]*)\{([^{}]*word-break: keep-all[^{}]*)\}/g)].map(
      ([, selector, body]) => ({ rule: `${file}: ${selector!.trim()}`, paired: body!.includes('overflow-wrap:') }),
    ),
  )
  expect(rules.length).toBeGreaterThan(0)
  expect(rules.filter((r) => !r.paired).map((r) => r.rule)).toEqual([])
})
