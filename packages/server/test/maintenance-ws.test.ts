import { expect, test, vi } from 'vitest'
import { open, create } from './agent-socket.js'

test('maintenance tracks only applied model choices', async () => {
  const { created, teams, sessions, send } = open()
  const sessionId = await created({ ...create, model: 'first' })
  await vi.waitFor(() => expect(sessions.state('h', sessionId).working).toBe(false))
  const change = { v: 1, type: 'agent.setOption', key: 'model', sessionId, hostId: 'h', reqId: 'model' } as const
  await expect(send({ ...change, value: 'unknown' })).rejects.toThrow()
  await send({ ...change, value: 'next' })
  expect(teams.maintenance.snapshot().models.map((m) => m.id)).toEqual(['first', 'next'])
})
