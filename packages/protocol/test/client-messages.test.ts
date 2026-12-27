import { describe, expect, it } from 'vitest'
import { ClientMessage, agentClientMessages } from '../src/index.js'

describe('agent.ts client messages', () => {
  const request = { v: 1, reqId: 'r', hostId: 'h' } as const
  const session = { v: 1, hostId: 'h', sessionId: 's' } as const
  const req = { ...session, reqId: 'r' }
  const start = { ...request, worktreeId: 'w', agent: 'codex' } as const
  const item = { ...req, itemId: 'i', revision: 1 }
  const messages = [
    { ...session, type: 'screen.viewing', on: true },
    { v: 1, type: 'attention.mute', hostId: 'h', scope: 'session', id: 's', duration: 'hour' },
    { ...request, type: 'agent.assistant', text: 'hi' },
    { ...start, type: 'agent.create', text: 'hi' },
    { ...item, type: 'agent.toolOutput' },
    { ...start, type: 'agent.skills' },
    { ...req, type: 'agent.commands' },
    { ...req, type: 'agent.older', cursor: { epoch: 'e', sequence: 1 } },
    { ...req, type: 'agent.attach' },
    { ...session, type: 'agent.detach' },
    { ...req, type: 'agent.retryLimit', itemId: 'i' },
    { ...session, type: 'agent.send', text: 'message' },
    { ...session, type: 'agent.stop' },
    { ...req, type: 'agent.forceStop', stopId: 'stop' },
    { ...item, type: 'agent.approve', optionId: 'ok' },
    { ...item, type: 'agent.answer', answers: [{ questionId: 'q', optionIds: ['a'] }] },
    { ...req, type: 'agent.queue', action: { op: 'resume' } },
    { ...request, type: 'agent.options' },
    { ...session, type: 'agent.setOption', key: 'model', value: 'test' },
    { ...session, type: 'agent.close' },
    { v: 1, type: 'asks.watch', on: true },
    { v: 1, type: 'work.watch', on: false },
    { ...req, type: 'agent.forkTerminal' },
    { ...start, type: 'agent.startTerminal' },
    { ...start, type: 'agent.launchTerminal', text: 'hello' },
    { ...req, type: 'agent.terminal' },
  ] satisfies ClientMessage[]
  it('keeps optional history request bounds', () => {
    const message = { ...req, type: 'agent.older', cursor: { epoch: 'e', sequence: 101 }, limit: 30, fromSequence: 31 }
    expect(ClientMessage.parse(message)).toEqual(message)
    expect(ClientMessage.safeParse({ ...message, limit: 201 }).success).toBe(false)
  })
  it('covers all non-terminal variants', () => {
    expect(messages.map((m) => m.type).sort()).toEqual(agentClientMessages.map((s) => s.shape.type.value).sort())
  })
  it.each(messages)('round trips $type and rejects an unsupported version', (message) => {
    expect(ClientMessage.safeParse(message).data).toEqual(message)
    expect(ClientMessage.safeParse({ ...message, v: 0 }).success).toBe(false)
  })
  it.each([
    { ...session, type: 'screen.viewing', on: 'true' },
    { v: 1, type: 'attention.mute', hostId: 'h', scope: 'worktree', id: 'w', duration: 'unknown' },
    { ...session, type: 'agent.send', text: '', files: [] },
    { ...item, type: 'agent.answer', answers: [] },
    { ...req, type: 'agent.older', cursor: { epoch: 'e', sequence: 0 } },
    { ...session, type: 'agent.setOption', key: 'permissionMode', value: 'unknown' },
    { ...start, type: 'agent.launchTerminal', text: 'hello', effort: 'high' },
  ])('rejects invalid $type', (message) => expect(ClientMessage.safeParse(message).success).toBe(false))
})
