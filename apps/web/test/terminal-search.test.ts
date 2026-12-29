import { test, expect } from 'vitest'
import { safeFind, terminalSearchError } from '../src/terminal/terminal-search.js'

test('finds decomposed Hangul in file names and does not split before a final consonant', () => {
  const matches = (term: string, text: string) =>
    safeFind((value, opts) => (opts?.regex ? new RegExp(value).test(text) : text.includes(value)), term)
  expect(matches('김치.txt', '김'.normalize('NFD') + '치.txt')).toBe(true)
  expect(matches('기', '김'.normalize('NFD'))).toBe(false)
  expect(matches('김치.txt', '김치Xtxt')).toBe(false)
})

test('accepts search terms up to 2 KiB in UTF-8 and checks syntax only for regular expressions', () => {
  expect(terminalSearchError('한'.repeat(682) + 'ab', false)).toBeNull()
  expect(terminalSearchError('한'.repeat(682) + 'abc', false)).toBe('term.shortenSearch')
  expect(terminalSearchError('('.repeat(2049), true)).toBe('term.shortenSearch')
  expect(terminalSearchError('(', false)).toBeNull()
  expect(terminalSearchError('(', true)).toBe('term.invalidRegex')
})

test('literal searches preserve punctuation across mixed normalized scripts and regex searches pass through', () => {
  const query = '가.é[ガ]'
  const find = (value: string, options?: { regex?: boolean }) => !!options?.regex && RegExp(value).test('가.é[ガ]')
  expect(safeFind(find, query)).toBe(true)
  expect(safeFind(find, '가.*', { regex: true })).toBe(true)
})

test.each([
  ['k', 'K'],
  ['Ω', 'Ω'],
  ['ß', 'ẞ'],
  ['ẞ', 'ß'],
  ['θ', 'ϴ'],
  ['ᾼ', 'ᾳ'],
  ['ᾀ', 'ᾈ'],
  ['å', 'Å'],
])('case insensitive search matches %s and %s alongside decomposed Hangul', (query, alternate) => {
  const text = alternate + '한'.normalize('NFD')
  const match = (pattern: string, options?: { caseSensitive?: boolean }) =>
    RegExp(pattern, options?.caseSensitive ? '' : 'i').test(text)
  expect(safeFind(match, query + '한')).toBe(true)
  expect(safeFind(match, query + '한', { caseSensitive: true })).toBe(false)
})

test('reports no match for invalid xterm coordinates and propagates unrelated errors', () => {
  const invalid = () => {
    throw new RangeError('Column only accepts positive integers')
  }
  expect(safeFind(invalid, '한')).toBe(false)
  expect(safeFind(invalid, 'x', { regex: true })).toBe(false)
  expect(() =>
    safeFind(() => {
      throw new Error('disconnected')
    }, 'x'),
  ).toThrow('disconnected')
})

test('a rejected regular expression clears previous matches, but a literal search cannot hide a syntax error', () => {
  const calls: string[] = []
  const find = (term: string, opts?: { regex?: boolean }) => {
    calls.push(term)
    if (opts?.regex && term) throw new SyntaxError('Invalid regular expression')
    return true
  }
  expect(safeFind(find, '(', { regex: true })).toBe(true)
  expect(calls).toEqual(['(', ''])
  expect(() => safeFind(find, '한')).toThrow(SyntaxError)
})
