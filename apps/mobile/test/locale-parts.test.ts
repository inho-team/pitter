import { translator } from '../src/i18n/text'
import { expect, test } from 'vitest'
import { parts as english } from '../src/i18n/text/en'
import { parts as korean } from '../src/i18n/text/ko'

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

test('approval deadlines explain what the time means in both languages', () => {
  expect(translator('ko')('approval.expiresAt', { time: '오후 3:04' })).toBe('오후 3:04까지 승인할 수 있어요')
  expect(translator('en')('approval.expiresAt', { time: '3:04 PM' })).toBe('You can approve until 3:04 PM.')
})
