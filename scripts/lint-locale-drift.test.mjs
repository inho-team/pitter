import assert from 'node:assert/strict'
import { test } from 'node:test'
import { audit, differences, format, prune } from './lint-locale-drift.mjs'

const app = (en, ko = en) => ({ en, ko })

test('a key in one app, or the same text in both, is not a difference', () => {
  assert.deepEqual(differences(app({ same: 'Save {n}', web: 'Web' }), app({ same: 'Save {n}', phone: 'Phone' })), {})
})

test('text is compared per language, and placeholders by name rather than order', () => {
  const web = app({ a: 'Open', b: '{n} of {total}', c: 'View {count} replies' }, { a: 'A', b: 'B', c: '{count}' })
  const phone = app({ a: 'Open', b: '{total}: {n}', c: '{n} replies' }, { a: 'a', b: 'B', c: '{n}' })
  assert.deepEqual(differences(web, phone), { a: ['ko'], b: ['en'], c: ['en', 'ko', 'placeholders'] })
})

test('an unrecorded difference fails, also on a key that records another kind', () => {
  assert.match(audit({ a: ['en'] }, {})[0], /^a: the web and phone "en" texts differ/)
  assert.match(audit({ a: ['en', 'placeholders'] }, { a: ['en'] })[0], /^a: the web and phone placeholders differ/)
  assert.deepEqual(audit({ a: ['en'] }, { a: ['en'] }), [])
})

test('a stale record fails until it is pruned, and pruning never records a new difference', () => {
  const found = { a: ['en'], fresh: ['ko'] }
  const recorded = { a: ['en', 'ko'], gone: ['en'] }
  assert.equal(audit(found, recorded).filter((error) => error.includes('Run --prune')).length, 2)
  assert.deepEqual(prune(found, recorded), { a: ['en'] })
})

test('the record is written the way prettier formats it', () => {
  assert.equal(format({ a: ['en', 'ko'], b: ['ko'] }), '{\n  "a": ["en", "ko"],\n  "b": ["ko"]\n}\n')
})
