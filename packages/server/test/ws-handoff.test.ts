import { expect, test, vi } from 'vitest'
import { LocalSessions } from '../src/agents/local-session.js'
import { open, create, screen } from './agent-socket.js'

test('handoff checks the viewer and project, then records both sides once across a restart', async () => {
  const { sessions, viewer, send, created, calls, options } = open()
  const sessionId = await created()
  await vi.waitFor(() => expect(sessions.state('h', sessionId).working).toBe(false))
  const ref = { v: 1, hostId: 'h', sessionId } as const
  await send({ ...ref, type: 'agent.attach', reqId: 'view' })
  const next = {
    ...create,
    reqId: 'handoff',
    agent: 'codex',
    text: 'reviewed',
    handoff: {
      sessionId,
      strategy: 'budgeted',
      turns: 2,
      tools: 1,
      omitted: { turns: 3, tools: 0, bytes: 18 },
      edited: true,
    },
  } as const
  await expect(send(next, screen())).rejects.toThrow()
  await expect(send({ ...next, worktreeId: 'other' })).rejects.toThrow()
  expect(calls).toHaveBeenCalledTimes(1)
  const [to, duplicate] = await Promise.all([created(next), created(next)])
  expect(duplicate).toBe(to)
  expect(calls).toHaveBeenCalledTimes(2)
  const marker = {
    kind: 'handoff',
    handoff: { from: { sessionId, agent: 'claude' }, to: { sessionId: to, agent: 'codex' }, edited: true },
  }
  expect(viewer.got.find((m) => m.type === 'agent.items' && m.items.some((i) => i.handoff))).toMatchObject({
    items: [marker],
  })
  await expect(send({ ...ref, type: 'agent.send', text: 'again' })).rejects.toThrow('read-only')
  await expect(send({ ...next, reqId: 'other' })).rejects.toThrow('read-only')
  await vi.waitFor(() => expect(sessions.state('h', to).working).toBe(false))
  sessions.dispose()
  const restored = new LocalSessions(options)
  try {
    for (const id of [sessionId, to])
      expect(restored.snapshot('h', id).items.filter((i) => i.handoff)).toMatchObject([marker])
    await expect(restored.submitAutomation({ ...ref, text: 'late', requestId: 'late' })).rejects.toThrow('read-only')
    expect(calls).toHaveBeenCalledTimes(2)
  } finally {
    restored.dispose()
  }
})
