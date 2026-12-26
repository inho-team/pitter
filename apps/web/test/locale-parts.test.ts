import { expect, test } from 'vitest'
import { parts as english } from '../src/i18n/messages/en.js'
import { parts as korean } from '../src/i18n/messages/ko.js'

test('each message belongs to one domain and has a matching translation', () => {
  const seen = new Set<string>()
  expect(english).toHaveLength(korean.length)
  for (const [i, part] of english.entries()) {
    const keys = Object.keys(part).sort()
    expect(keys).toEqual(Object.keys(korean[i]!).sort())
    for (const key of keys) {
      expect(seen.has(key), key).toBe(false)
      seen.add(key)
    }
  }
})
