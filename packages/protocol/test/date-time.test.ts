import { expect, test } from 'vitest'
import { formatDateTime } from '../src/index.js'

test('message times follow the app language and local calendar across midnight and year boundaries', () => {
  const at = (day: number) => new Date(2026, 0, day, 15, 4, 58).getTime()
  const label = (day: number, lang: string) => formatDateTime(at(day), lang, 'message', at(3))
  expect(label(3, 'ko')).toBe('오후 3:04')
  expect(label(2, 'ko')).toBe('어제 오후 3:04')
  expect(label(1, 'ko')).toBe('1월 1일 오후 3:04')
  expect(label(0, 'ko')).toBe('2025년 12월 31일 오후 3:04')
  expect(label(3, 'en')).toBe('3:04 PM')
  expect(label(2, 'en')).toBe('Yesterday 3:04 PM')
  expect(label(1, 'en')).toBe('Jan 1, 3:04 PM')
  expect(label(0, 'en')).toBe('Dec 31, 2025, 3:04 PM')
  expect(formatDateTime(at(3), 'en', 'dated', at(3))).toBe('Jan 3, 3:04 PM')
  expect(formatDateTime(NaN, 'ko')).toBe('')
})
