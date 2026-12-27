import { expect, test } from 'vitest'
import { DraftName, goalCheck, starter, starterText, toggleStarter, refinedText, starterOptions } from '../src/index.js'

test('startup paragraphs are editable templates in both languages', () => {
  expect(DraftName.options).toContain('starter_autonomy')
  for (const name of ['starter_autonomy', 'starter_checkpoint'] as const) {
    expect(starter(name, 'ko').body).toMatch(/[가-힣]/)
    expect(starter(name, 'en').body).not.toMatch(/[가-힣]/)
  }
})

test('only an explicitly inserted, intact paragraph is removable', () => {
  const original = 'First\n\ncustom\n\nTask  '
  const first = toggleStarter(original, undefined, 'starter_autonomy', 'custom')
  expect(first.text).toBe(original + '\n\ncustom')
  expect(toggleStarter(first.text, first.selected, 'starter_autonomy', 'new version').text).toBe(original)
  expect(starterText(original, first.selected)).toBe(original)
  const second = toggleStarter(first.text, first.selected, 'starter_checkpoint', 'pause')
  expect(second.text).toBe(original + '\n\npause')
  expect(starterText(second.text + '\nmore', second.selected)).toBe(original + '\nmore')
  expect(starterText(second.text + '!', second.selected)).toBe(second.text + '!')
  const empty = toggleStarter('', undefined, 'starter_checkpoint', 'pause')
  expect(starterText(empty.text, empty.selected)).toBe('')
})

test.each([
  ['', 'ko', false],
  ['잘 고쳐줘', 'ko', true],
  ['전체 다 되게 해 주세요', 'ko', true],
  ['로그인 화면에서 버튼을 누르면 오류가 나는 문제를 고쳐 주세요', 'ko', false],
  ['Fix it', 'en', true],
  ['Fix everything and run tests', 'en', true],
  ['Fix src/login.ts and run pnpm test', 'en', false],
  ['Make the settings page faster', 'en', true],
  ['Update all buttons in Login.tsx only and verify with pnpm test', 'en', false],
] as const)('checks %s locally', (text, lang, hint) => expect(goalCheck(text, lang)).toBe(hint))

test('refinement preserves a preset picked before typing and respects ticket size', () => {
  const first = toggleStarter('', undefined, 'starter_checkpoint', 'Pause')
  const draft = refinedText('New goal', first.selected, 8000)
  expect(draft?.text).toBe('New goal\n\nPause')
  expect(starterText(draft!.text, draft!.selected)).toBe('New goal')
  expect(refinedText('x'.repeat(8000), first.selected, 8000)).toBeUndefined()
  expect(starterOptions('x'.repeat(7999), undefined, {}, 'ko', 8000).choices.every((c) => c.disabled)).toBe(true)
})
