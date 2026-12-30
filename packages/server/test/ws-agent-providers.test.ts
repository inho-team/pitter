import { expect, test, vi } from 'vitest'
import { open, create } from './agent-socket.js'
import { checkRetired } from '../src/app/agent-resume.js'

test('a stale client cannot write to a retired chat or launch its terminal', () => {
  const ref = { v: 1, hostId: 'h', sessionId: 's', reqId: 'r' } as const
  const watcher = {
    find: () => ({ ...ref, worktreeId: 'w', agent: 'gemini', title: 'Old', updatedAt: 0, status: 'idle' as const }),
  }
  expect(() => checkRetired(watcher, { ...ref, type: 'agent.send', text: 'again' })).toThrow()
  expect(() => checkRetired(watcher, { ...ref, type: 'agent.terminal' })).toThrow()
})

test('Antigravity starts with approval and cannot switch to automatic approval', async () => {
  const { created, sessions, send, viewer } = open()
  const sessionId = await created({ ...create, agent: 'antigravity' })
  await vi.waitFor(() => expect(sessions.state('h', sessionId).working).toBe(false))
  const ref = { v: 1, hostId: 'h', sessionId, reqId: 'r' } as const
  await send({ ...ref, type: 'agent.options' })
  expect(viewer.got.at(-1)).toMatchObject({ current: { permissionMode: 'ask' }, permissionModes: ['ask'] })
  await expect(send({ ...ref, type: 'agent.setOption', key: 'permissionMode', value: 'auto' })).rejects.toThrow()
})
