import { expect, test, vi } from 'vitest'
import { sendAgentMessage, agentLoad } from '../src/agent-session.js'
const calls: { params: Record<string, unknown> }[] = []
let page: Record<string, unknown> = {}
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrcaRaw: async (_conn: unknown, _method: string, params: Record<string, unknown>) => {
    calls.push({ params })
    return { id: 'x', ok: true, result: { ok: true, fence: 3, value: {}, page } }
  },
}))
test('checks the turn after capture and sends only a bound continuation', async () => {
  const check = vi.fn(async () => {})
  const recovery = { itemId: 'failed-turn', check }
  await sendAgentMessage({}, 'sess-0001', 2, 'Continue.', [], { recovery })
  expect(check).toHaveBeenCalledOnce()
  expect(calls[0]?.params).toMatchObject({
    envelope: { sessionId: 'sess-0001' },
    usageLimitContinuationOfTurnItemId: 'failed-turn',
  })
  check.mockRejectedValueOnce(new Error('Changed'))
  await expect(sendAgentMessage({}, 'sess-0001', 2, 'Continue.', [], { recovery })).rejects.toThrow('Changed')
  expect(calls).toHaveLength(1)
})

test('recovery requires a failed latest turn from the requested session', async () => {
  page = { sessionId: 'other', latestTurn: { itemId: 'cut', turn: { outcome: 'failure' } } }
  expect(await agentLoad({}, 'sess-0001')).not.toHaveProperty('failedItemId')
  page.sessionId = 'sess-0001'
  expect(await agentLoad({}, 'sess-0001')).toHaveProperty('failedItemId', 'cut')
})
