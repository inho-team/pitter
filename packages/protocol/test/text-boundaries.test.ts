import { describe, expect, it } from 'vitest'
import { flat, noControl, oneLine, gitName, koreanText, koreanVideoText } from '../src/index.js'

describe('plain-text.ts', () => {
  it('strips control and direction overrides without splitting joined emoji', () => {
    expect(noControl('\x1b한\u202e글\u2066👩‍💻\u2069')).toBe('한글👩‍💻')
    expect(noControl('a\nb\tc\0d')).toBe('abcd')
  })
  it('separates columns and lines with one space', () => {
    expect(flat('  a\nb\t c\u202e  d  ')).toBe('a b c d')
    expect(flat('\r\n\t')).toBe('')
  })
})
describe('cli-input.ts', () => {
  it('limits terminal input to a nonempty line', () => {
    expect(oneLine(3).safeParse('abc').success).toBe(true)
    for (const value of ['', 'abcd', 'a\n', '\0', '\x1b', '\x7f', '\t'])
      expect(oneLine(3).safeParse(value).success).toBe(false)
  })
  it('allows branch names but not flags or blank values', () => {
    expect(gitName.safeParse('feature/새-기능').success).toBe(true)
    for (const value of ['-x', '  ', 'a\rb', 'x'.repeat(201)]) expect(gitName.safeParse(value).success).toBe(false)
  })
})
// Exercise the internal lookup and validation functions through the public translators.
describe('i18n/lookup.ts koreanLookup', () => {
  it('keeps arguments opaque and refuses multiline names', () => {
    expect(koreanText('Choose the project folder again.')).toBe('프로젝트 폴더를 다시 선택하세요.')
    expect(koreanText('No such device: Choose the project folder again.')).toBe(
      '기기가 없다: Choose the project folder again.',
    )
    const multiline = 'No such device: name\nother'
    expect(koreanText(multiline)).toBe(multiline)
  })
  it('translates nested slots through four levels', () => {
    const inner = 'unsupported encoder: x265'
    expect(koreanVideoText('error: '.repeat(4) + inner)).toBe('오류: '.repeat(4) + '지원하지 않는 인코더입니다. x265')
    expect(koreanVideoText('error: '.repeat(5) + inner)).toBe('오류: '.repeat(5) + inner)
  })
  it('keeps the prefix and requires a known cause in strict mode', () => {
    expect(koreanText('git.fetch: failed: Choose the project folder again.')).toBe(
      'git.fetch: failed: 프로젝트 폴더를 다시 선택하세요.',
    )
    expect(koreanText('error: custom output')).toBe('error: custom output')
    expect(koreanVideoText('error: custom output')).toBe('오류: custom output')
    expect(koreanText('not verified')).toBe('not verified')
  })
  it('stops matching messages longer than 4000 characters', () => {
    const text = 'No such device: '.padEnd(4000, 'x')
    expect(koreanText(text)).toMatch(/^기기가 없다/)
    expect(koreanText(text + 'x')).toBe(text + 'x')
  })
})
describe('i18n/validation.ts validationInKorean', () => {
  it.each([
    ['Too big: expected string to have <=10 characters', '10문자 이하'],
    ['Too small: expected file to have >=2 bytes', '2바이트 이상'],
    ['Too small: expected array to have >3 items', '3개 초과'],
    ['Too big: expected set to have <4 entries', '4개 미만'],
    ['Invalid input: expected number, received string', '예상 타입은 number'],
    ['Invalid ISO date', '잘못된 ISO 날짜'],
    ['Unrecognized keys: "x", "y"', '인식할 수 없는 키'],
  ])('localizes %s', (input, fragment) => expect(koreanText(input)).toContain(fragment))
  it('does not partially translate an unknown list of issues', () => {
    const text = 'name Invalid input; body Invalid library output'
    expect(koreanText(text)).toBe(text)
  })
})
