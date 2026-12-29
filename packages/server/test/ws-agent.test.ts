import { expect, test, vi } from 'vitest'
import { resumeCommand } from '../src/app/agent-resume.js'
import { open, create } from './agent-socket.js'

test('fork commands reject option-shaped ids, shell syntax and unsupported engines', () => {
  expect(resumeCommand('codex', 'safe-1', true)).toBe('codex fork safe-1')
  expect(resumeCommand('grok', 'safe-2', true)).toBe('grok --resume safe-2 --fork-session')
  expect(resumeCommand('pi', 'safe-3', true)).toBeUndefined()
  for (const id of ['--last', 'a b', 'x;y', '$(x)']) expect(resumeCommand('claude', id, true)).toBeUndefined()
})

test('selects a routed agent in ask mode and checks follow-ups before sending', async () => {
  const pick = { agent: 'codex', notice: 'Switch to Codex' } as const
  const router = {
    pick: vi.fn(() => pick),
    check: vi.fn(() => {
      throw Error('limit')
    }),
    recordStart: vi.fn(),
  }
  const { created, viewer, calls, send, watcher } = open(undefined, router)
  const sessionId = await created({ ...create, model: 'first', effort: 'high' })
  expect(watcher.find('h', sessionId)?.agent).toBe('codex')
  expect(viewer.got.at(-1)).toMatchObject({ type: 'agent.created', switched: pick })
  expect(calls.mock.calls[0]?.[0]).toMatchObject({
    text: '[Pitter · Switch to Codex]\nstart',
    effort: undefined,
    model: undefined,
  })
  expect(router.recordStart).toHaveBeenCalledWith('h', sessionId, 'claude', pick)
  router.pick.mockImplementation(() => {
    throw Error('limit')
  })
  expect(await created({ ...create, model: 'first', effort: 'high' })).toBe(sessionId)
  await expect(created({ ...create, model: 'different' })).rejects.toThrow('changed')
  expect(router.recordStart).toHaveBeenCalledTimes(1)
  await expect(send({ v: 1, type: 'agent.send', hostId: 'h', sessionId, text: 'more' })).rejects.toThrow('limit')
  expect(calls).toHaveBeenCalledTimes(1)
})
