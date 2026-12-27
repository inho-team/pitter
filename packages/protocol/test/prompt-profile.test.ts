import { expect, test } from 'vitest'
import { visibleRequest } from '../src/assistant.js'
import { matchProfile, modelFamily, PromptProfile } from '../src/prompt-profile.js'

test('a standalone profile header and adapter stay out of conversation history', () => {
  expect(visibleRequest('[Pitter 모델 프로필: gpt v1]\nGuide\n[Pitter 사용자 요청]\nHello')).toBe('Hello')
})

test('explicit choice, longest model prefix, engine and generic in order', () => {
  const rows = [
    { id: 'gpt', match: { modelPrefixes: ['gpt-'] } },
    { id: 'kimi', match: { modelPrefixes: ['gpt-special'] } },
    { id: 'claude', match: { engines: ['claude'] } },
  ] as Pick<PromptProfile, 'id' | 'match'>[]
  const target = { engine: 'claude', model: 'provider/GPT-special-1' }
  expect(matchProfile({ ...target, promptProfile: 'generic' }, rows)).toBe('generic')
  expect(matchProfile(target, rows)).toBe('kimi')
  expect(matchProfile({ ...target, model: 'gpt-special:latest' }, rows)).toBe('kimi')
  expect(matchProfile({ engine: 'claude' }, rows)).toBe('claude')
  expect(matchProfile({}, rows)).toBe('generic')
})
test('profile data cannot alter permission or approval settings', () => {
  const base = { id: 'gpt', version: 1, match: {}, instructionFile: 'AGENTS.md', adapter: 'Guide', hash: 'abc' }
  expect(PromptProfile.parse(base)).toEqual(base)
  for (const field of ['permissionMode', 'approval', 'allow', 'tools'])
    expect(PromptProfile.safeParse({ ...base, [field]: 'all' }).success).toBe(false)
})

test('review families use actual models before engines and ignore manual prompt choices', () => {
  expect(modelFamily({ engine: 'claude', model: 'gateway/GPT-5', promptProfile: 'kimi' })).toBe('gpt')
  expect(modelFamily({ engine: 'codex', model: 'vendor:gemini-3' })).toBe('gemini')
  expect(modelFamily({ engine: 'codex', model: 'glm-5' })).toBe('glm')
  expect(modelFamily({ engine: 'codex' })).toBe('gpt')
  expect(modelFamily({ engine: 'claude' })).toBe('claude')
  expect(modelFamily({ engine: 'other', model: 'unknown' })).toBeUndefined()
})
