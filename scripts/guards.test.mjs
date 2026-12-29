import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import test from 'node:test'
import registered from './guards.json' with { type: 'json' }

test('guards.json lists every lint script and guard test exactly once', () => {
  const files = readdirSync(import.meta.dirname)
    .filter((name) => /^lint-.*\.mjs$|\.test\.mjs$/.test(name))
    .sort()
  assert.deepEqual(registered.toSorted(), files)
})
