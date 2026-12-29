import { expect, test } from 'vitest'
import {
  AssistantPatch,
  ClientMessage,
  CliStart,
  ENGINES,
  KibitzerRequest,
  MemberInput,
  MemberPatch,
  PromptProfileId,
  readStoredSettings,
  refinementModel,
  usageEngines,
} from '../src/index.js'

test('saved bot settings migrate without carrying over a retired model or effort', () => {
  const saved = { engine: 'gemini', model: 'old', promptProfile: 'gemini' }
  const current = { engine: 'antigravity', model: null, promptProfile: 'antigravity' }
  expect(MemberInput.parse({ name: 'A', ...saved })).toEqual({ name: 'A', ...current })
  expect(MemberPatch.parse(saved)).toEqual(current)
  expect(AssistantPatch.parse({ ...saved, effort: 'high' })).toEqual({ ...current, effort: null })
  expect(MemberPatch.parse({ role: 'review' })).toEqual({ role: 'review' })
  expect(AssistantPatch.parse({ engine: 'antigravity', model: 'chosen' })).toEqual({
    engine: 'antigravity',
    model: 'chosen',
  })
  expect(PromptProfileId.safeParse('gemini').success).toBe(false)
})

test('routing merges the old and current entries without retaining the retired fallback', () => {
  expect(ENGINES).toEqual(['claude', 'codex', 'antigravity'])
  expect(usageEngines).toEqual(ENGINES)
  const routing = {
    session: 90,
    weekly: 85,
    order: ['codex', 'gemini', 'claude', 'antigravity'],
    consent: true,
    notify: true,
    model: { engine: 'gemini', from: 'old', to: 'old-mini' },
  }
  const settings = readStoredSettings({
    usage: { routing },
    nativeChatProviders: { gemini: true, antigravity: false },
    startAgentLayout: { order: ['gemini', 'codex'], hidden: ['gemini'] },
  })
  expect(settings.usage.routing).toEqual({
    session: 90,
    weekly: 85,
    order: ['codex', 'antigravity', 'claude'],
    consent: false,
    notify: true,
  })
  expect(settings.nativeChatProviders).toEqual({ antigravity: false })
  expect(settings.startAgentLayout).toEqual({ order: ['codex'], hidden: [] })
  expect(readStoredSettings(settings)).toEqual(settings)
})

test('live chat, terminal and CLI requests never change the requested agent', () => {
  const start = { v: 1, hostId: 'h', worktreeId: 'w', reqId: 'r' }
  for (const type of ['agent.create', 'agent.startTerminal', 'agent.launchTerminal']) {
    const message = { ...start, type, ...(type !== 'agent.startTerminal' && { text: 'test' }) }
    expect(ClientMessage.safeParse({ ...message, agent: 'gemini' }).success).toBe(false)
    expect(ClientMessage.parse({ ...message, agent: 'antigravity' })).toMatchObject({ agent: 'antigravity' })
  }
  const request = {
    requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    worktreeId: 'w',
    body: 'test',
    from: { here: { cwd: '/', real: '/' } },
  }
  expect(CliStart.safeParse({ ...request, agent: 'gemini' }).success).toBe(false)
  expect(CliStart.parse({ ...request, agent: 'antigravity' }).agent).toBe('antigravity')
})

test('text-only features require an engine that can disable tools', () => {
  for (const engine of ['gemini', 'antigravity']) {
    expect(KibitzerRequest.safeParse({ op: 'enable', engine, dailyTokens: 100 }).success).toBe(false)
    expect(refinementModel([{ id: 'local', isLocal: true, state: 'connected' }], () => [engine])).toBeUndefined()
  }
})

test('an Antigravity chat requires approval and never accepts wider access', () => {
  const create = {
    v: 1,
    type: 'agent.create',
    hostId: 'h',
    worktreeId: 'w',
    reqId: 'r',
    agent: 'antigravity',
    text: 'test',
  }
  expect(ClientMessage.safeParse({ ...create, permissionMode: 'ask' }).success).toBe(true)
  for (const permissionMode of ['accept-edits', 'auto', 'full-access'])
    expect(ClientMessage.safeParse({ ...create, permissionMode }).success).toBe(false)
})
