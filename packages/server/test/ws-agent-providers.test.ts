import { expect, test } from 'vitest'
import { open } from './agent-socket.js'

test('a stale client cannot write to a retired chat or launch its terminal', async () => {
  const t = await open()
  await t.until(() => t.fake.statusSubs.length > 0)
  t.fake.statusSubs[0]!.sink.onSnapshot([
    {
      hostId: t.hostId,
      sessionId: 's1',
      worktreeId: 'wt-1',
      agent: 'gemini',
      status: 'idle',
      title: 'x',
      updatedAt: 1,
    },
  ])
  const ref = { hostId: t.hostId, sessionId: 's1' }
  t.send({ type: 'agent.send', ...ref, reqId: 'old', text: 'blocked' })
  expect(await t.until((m) => m.type === 'error' && m.reqId === 'old')).toMatchObject({ type: 'error' })
  t.send({ type: 'agent.terminal', ...ref, reqId: 'term' })
  expect(await t.until((m) => m.type === 'error' && m.reqId === 'term')).toMatchObject({ type: 'error' })
  expect(t.fake.agentCalls.some((c) => c.method === 'createTerminal' || c.method === 'sendAgentMessage')).toBe(false)
  t.ws.close()
})
test('Antigravity starts with approval and cannot switch to automatic approval', async () => {
  const t = await open()
  try {
    const target = { hostId: t.hostId, agent: 'antigravity', worktreeId: 'wt-1' }
    const set = { type: 'agent.setOption', hostId: t.hostId, sessionId: 'sess-new' }
    t.send({ ...target, type: 'agent.create', reqId: 'start', text: 'hi' })
    await t.until((m) => m.type === 'agent.created')
    expect(t.fake.agentCalls.find((c) => c.method === 'create')?.args).toMatchObject([
      { agent: 'antigravity', permissionMode: 'ask' },
    ])
    await t.until(() => t.fake.statusSubs.length > 0)
    t.fake.statusSubs[0]!.sink.onSnapshot([
      { ...target, sessionId: 'sess-new', status: 'idle', title: 'hi', updatedAt: 1 },
    ])
    await t.until((m) => m.type === 'agents.changed' && m.sessions.some((s) => s.agent === 'antigravity'))
    t.send({ ...set, reqId: 'unsafe', key: 'permissionMode', value: 'auto' })
    await t.until((m) => m.type === 'error' && m.reqId === 'unsafe')
    expect(t.fake.agentCalls.some((c) => c.method === 'setOption')).toBe(false)
  } finally {
    t.ws.close()
  }
})
