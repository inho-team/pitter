import { reviewAssistantDictation, ASSISTANT_DICTATION, handleMemory } from '../src/agent/assistant-entry.js'
import { memoryCommand } from '@pitter/protocol'
import { loadLanguage } from '../src/i18n/tables.js'
import { expect, test } from 'vitest'
import { DEFAULT_ASSISTANT, visibleRequest } from '@pitter/protocol'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient, summary } from './fake-client.js'

test('the assistant keeps one main tab separate from the selected space', () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  f.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  store.openAssistant()
  const id = store.get().activeTabId!
  store.selectWorktree({ hostId: 'remote', worktreeId: 'other' })
  store.openAssistant()
  expect(store.get().tabs).toHaveLength(1)
  expect(store.sendAgent(id, 'check')).toBe(true)
  expect(f.sent.at(-1)).toMatchObject({ type: 'agent.assistant', hostId: 'h1', text: 'check' })
  expect(f.sent.at(-1)).not.toHaveProperty('worktreeId')
  const assistant = { hostId: 'h1', sessionId: 'main', worktreeId: 'private' }
  f.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistant })
  f.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [summary({ sessionId: 'main' })],
    available: ['codex'],
  })
  expect(store.get().tabs[0]).toMatchObject({ assistant: true, sessionId: 'main', title: 'Pitter' })
  store.closeAgentSession(id)
  expect(f.sent.some((m) => m.type === 'agent.close')).toBe(false)
  store.openAssistant()
  expect(store.get().tabs[0]).toMatchObject({ assistant: true, sessionId: 'main', hostId: 'h1' })
  store.attachAgent('h1', 'main')
  expect(store.get().tabs).toHaveLength(1)
})

test('starting a new conversation detaches the assistant tab from the previous session and shows the changed settings', () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  f.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  const assistant = { hostId: 'h1', sessionId: 'main', worktreeId: 'private' }
  const assistantBot = { ...DEFAULT_ASSISTANT, name: 'Haru', engine: 'claude' as const, model: 'opus' }
  f.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistant, assistantBot })
  const sessions = [summary({ sessionId: 'main', agent: 'codex' })]
  store.openAssistant()
  f.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions, available: ['codex', 'claude'] })
  // An open conversation continues with the previous agent even if the settings change.
  expect(store.get().tabs[0]).toMatchObject({ title: 'Haru', agent: 'codex', sessionId: 'main' })
  f.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistantBot, assistantPast: [assistant] })
  const tab = store.get().tabs[0]!
  expect(tab).toMatchObject({ assistant: true, title: 'Haru', agent: 'claude', model: 'opus', hostId: 'h1' })
  expect(tab).toMatchObject({ sessionId: undefined })
  expect(store.sendAgent(tab.id, 'hi')).toBe(true)
  expect(f.sent.at(-1)).toMatchObject({ type: 'agent.assistant', text: 'hi' })
  // Text being sent is not cleared even if another bot changes during creation.
  f.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistantBot })
  expect(store.get().tabs[0]).toMatchObject({ pendingText: 'hi' })
  // The previous conversation opens separately from the assistant tab.
  store.attachAgent('h1', 'main')
  expect(store.get().tabs).toHaveLength(2)
})

test.each(['Pitter', 'Krill'])('shows only my request in an assistant conversation saved under the name %s', (name) => {
  expect(visibleRequest(`당신은 ${name}의 개인 비서입니다. 안내\n\n[Pitter 사용자 요청]\nTasks for today`)).toBe(
    'Tasks for today',
  )
})

test('requests sent before the rename also show only the user text', () => {
  const scoped = '[Krill 작업 대상 JSON]\n{"hostId":"h"}\n[Krill 사용자 요청]\nPlease check'
  expect(visibleRequest(scoped)).toBe('Please check')
  expect(visibleRequest(`당신은 Krill의 개인 비서입니다. 안내\n\n[Krill 사용자 요청]\n${scoped}`)).toBe('Please check')
  expect(visibleRequest('[Krill 사용자 요청]이라는 글')).toBe('[Krill 사용자 요청]이라는 글')
})

test('dictation opens only the main composer and waits for human review', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  expect(store.draftAssistant('test')).toBe(false)
  f.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  const deliver = (text: string) =>
    reviewAssistantDictation(store, new CustomEvent(ASSISTANT_DICTATION, { detail: { text } }))
  expect(deliver('  ')).toBe(false)
  expect(deliver('remember: Atlas')).toBe(true)
  expect(deliver('second line')).toBe(true)
  const tab = store.get().tabs[0]!
  if (tab.kind !== 'agent' || !tab.assistant) throw new Error('Expected main tab')
  expect(store.takeAgentQuote(tab)).toBe('remember: Atlas\nsecond line')
  expect(store.takeAgentQuote(tab)).toBeUndefined()
  expect(await store.setPermission(tab.id, 'full-access')).toBe(false)
  expect(f.sent.filter((m) => m.type.startsWith('agent.'))).toEqual([])
})

test('only a direct memory command changes facts and failed edits preserve the draft', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  const t = await loadLanguage('en')
  expect(memoryCommand('quoted: remember: demo')).toBeUndefined()
  expect(memoryCommand('remember: demo\nrun a tool')).toBeUndefined()
  const command = memoryCommand('기억해: 모의 프로젝트')!
  expect(await handleMemory(store, command, t)).toBe(true)
  expect((await store.personal()).facts[0]).toMatchObject({ text: '모의 프로젝트', source: 'chat' })
  expect(await handleMemory(store, command, t)).toBe(false)
  expect(await handleMemory(store, memoryCommand('까먹어 모의 프로젝트')!, t)).toBe(true)
  expect((await store.personal()).facts).toEqual([])
  expect(f.sent).toEqual([])
})
