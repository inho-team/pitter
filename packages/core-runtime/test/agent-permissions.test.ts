import { expect, test } from 'vitest'
import { agentPermissionModes } from '../src/agent-permissions.js'

const caps = ['agent-session.permission-modes.v1']

test('per-chat permissions depend on both the capability and the selected tool', () => {
  expect(agentPermissionModes('claude', [])).toEqual([])
  expect(agentPermissionModes('claude', caps)).toEqual(['ask', 'accept-edits', 'auto', 'full-access'])
  expect(agentPermissionModes('antigravity', caps)).toEqual(['ask'])
  expect(agentPermissionModes('copilot', caps)).toEqual(['ask', 'auto', 'full-access'])
  expect(agentPermissionModes('hermes', caps)).toEqual(['ask', 'accept-edits', 'full-access'])
  expect(agentPermissionModes('opencode2', caps)).toEqual(['ask', 'full-access'])
})

test.each(['gemini', 'unknown', 'pi', 'constructor', '__proto__', 'toString'])(
  '%s has no permission choices',
  (agent) => {
    expect(agentPermissionModes(agent, caps)).toEqual([])
  },
)

test('editing one list cannot change permission choices in another chat', () => {
  agentPermissionModes('codex', caps).pop()
  expect(agentPermissionModes('codex', caps)).toEqual(['ask', 'auto', 'full-access'])
  expect(agentPermissionModes('kimi', caps)).toEqual(['ask', 'auto', 'full-access'])
})
