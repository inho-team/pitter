import { expect, test } from 'vitest'
import { open } from './agent-socket.js'
test('maintenance observes the engine default once and a successful model switch independently', async () => {
  const t = await open({ agentOptions: async () => ({ models: [], current: { model: 'claude-default' } }) })
  const message = { type: 'agent.create', hostId: t.hostId, worktreeId: 'wt-1', agent: 'claude', text: 'hi' }
  t.send({ ...message, reqId: 'first' })
  await t.until((m) => m.type === 'maintenance.changed' && m.state.models[0]?.id === 'claude-default')
  t.send({ type: 'maintenance.action', id: 'claude-default', action: 'later', reqId: 'later' })
  await t.until((m) => m.type === 'agent.done' && m.reqId === 'later')
  // Finish the first turn before launching another session in the same folder.
  await t.until(() => t.fake.statusSubs.length > 0)
  const sink = t.fake.statusSubs[0]!.sink
  const first = { hostId: t.hostId, worktreeId: 'wt-1', sessionId: 'sess-new', agent: 'claude', title: 'first' }
  sink.onSnapshot([{ ...first, status: 'working', updatedAt: 1 }])
  sink.onStatus({ ...first, status: 'idle', updatedAt: 2 })
  t.send({ ...message, reqId: 'second' })
  await t.until((m) => m.type === 'agent.created' && m.reqId === 'second')
  t.send({
    type: 'agent.setOption',
    key: 'model',
    value: 'claude-next',
    hostId: t.hostId,
    sessionId: 'sess-new',
    reqId: 'next',
  })
  const update = await t.until((m) => m.type === 'maintenance.changed' && m.state.models.length === 2)
  expect(update).toMatchObject({
    state: {
      models: [
        { id: 'claude-default', status: 'later' },
        { id: 'claude-next', status: 'new' },
      ],
    },
  })
  expect(t.got.filter((m) => m.type === 'maintenance.changed' && m.state.models[0]?.status === 'new')).toHaveLength(1)
  t.ws.close()
})
