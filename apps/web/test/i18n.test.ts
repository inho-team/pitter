import { expect, test } from 'vitest'
import { en } from '../src/i18n/en.js'
import { pickDefaultLanguage } from '../src/i18n/index.js'
import { ko } from '../src/i18n/ko.js'

test('the Korean text has the same keys as the English', () => {
  expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort())
})

test('Korean when the OS language is ko-KR, otherwise English', () => {
  expect(pickDefaultLanguage('ko-KR')).toBe('ko')
  expect(pickDefaultLanguage('ko')).toBe('ko')
  expect(pickDefaultLanguage('en-US')).toBe('en')
  expect(pickDefaultLanguage('ja-JP')).toBe('en')
})

test('Korean product terms stay consistent across mobile, workflow and sidebar labels', () => {
  expect(ko['mobile.teams']).toBe('봇')
  expect(ko['wf.agent']).toBe('봇')
  expect(ko['git.noWorktree']).toContain('스페이스')
  expect(Object.values(ko).filter((text) => /\b(?:Bots?|Spaces)\b/.test(text))).toEqual([])
})

test('approval deadlines and notification switches describe what they cover', () => {
  expect(ko['approval.expiresAt']).toBe('{time}까지 승인할 수 있어요')
  expect(en['approval.expiresAt']).toBe('You can approve until {time}.')
  expect(ko['settings.notify.needsYou']).toMatch(/질문.*승인.*브라우저 로그인.*권한.*앱 조작/)
  expect(ko['settings.notify.inbox']).toBe('워크플로 승인 요청')
  expect(ko['storeError.unknownTree']).not.toContain('agent.create')
})
