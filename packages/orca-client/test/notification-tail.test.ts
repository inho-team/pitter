import { expect, test, vi } from 'vitest'
const calls: unknown[] = []
let reply: unknown
vi.mock('../src/rpc.js', () => ({
  callOrcaRaw: async (_: unknown, method: string, params: unknown) => {
    calls.push({ method, params })
    return { ok: true, result: reply }
  },
}))

test('notification lookup reads only the bounded tail for the intended session', async () => {
  const { notificationTail } = await import('../src/notification-tail.js')
  reply = {
    page: {
      sessionId: 's',
      items: [
        {
          itemId: 'm',
          turnScope: { kind: 'turn', turnItemId: 't' },
          body: { kind: 'message', role: 'assistant', text: 'Ready' },
        },
      ],
    },
  }
  expect(await notificationTail({}, 's')).toMatchObject([{ id: 'm', turnId: 't' }])
  expect(calls).toEqual([{ method: 'agentSession.history', params: { sessionId: 's', direction: 'tail', limit: 16 } }])
  expect(await notificationTail({}, 'different')).toEqual([])
})
