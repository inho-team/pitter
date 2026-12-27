import { test, expect } from 'vitest'
import { open } from './agent-socket.js'
test('handoff checks source identity and records both sides only after creating a new session', async () => {
  const t = await open()
  await t.until(() => t.fake.statusSubs.length > 0)
  t.fake.statusSubs[0]!.sink.onSnapshot([
    {
      hostId: t.hostId,
      sessionId: 's',
      worktreeId: 'wt-1',
      agent: 'claude',
      status: 'idle',
      title: 'source',
      updatedAt: 1,
    },
  ])
  t.send({ type: 'agent.attach', reqId: 'open', hostId: t.hostId, sessionId: 's' })
  await t.until(() => t.fake.agentStreams.length > 0)
  t.fake.agentStreams[0]!.sink.onPage({ items: [], working: false, fence: 1 })
  await t.until((m) => m.type === 'agent.snapshot')
  const create = {
    type: 'agent.create',
    hostId: t.hostId,
    worktreeId: 'wt-1',
    agent: 'codex',
    text: 'reviewed',
    handoff: {
      sessionId: 's',
      strategy: 'budgeted',
      turns: 2,
      tools: 1,
      omitted: { turns: 3, tools: 0, bytes: 18 },
      edited: true,
    },
  }
  t.send({ ...create, reqId: 'bad', worktreeId: 'another' })
  await t.until((m) => m.type === 'error' && m.reqId === 'bad')
  expect(t.fake.agentCalls.some((c) => c.method === 'create')).toBe(false)
  t.send({ ...create, reqId: 'ok' })
  await t.until((m) => m.type === 'agent.created')
  const marker = {
    kind: 'handoff',
    handoff: { from: { sessionId: 's', agent: 'claude' }, to: { sessionId: 'sess-new', agent: 'codex' }, edited: true },
  }
  expect(await t.until((m) => m.type === 'agent.items' && m.items.some((i) => !!i.handoff))).toMatchObject({
    items: [marker],
  })
  t.send({ type: 'agent.attach', reqId: 'dest', hostId: t.hostId, sessionId: 'sess-new' })
  await t.until(() => t.fake.agentStreams.length > 1)
  t.fake.agentStreams[1]!.sink.onPage({ items: [], working: true, fence: 1 })
  expect(await t.until((m) => m.type === 'agent.snapshot' && m.sessionId === 'sess-new')).toMatchObject({
    items: [marker],
  })
  t.send({ type: 'agent.send', reqId: 'read-only', hostId: t.hostId, sessionId: 's', text: 'again' })
  await t.until((m) => m.type === 'error' && m.reqId === 'read-only')
  t.ws.close()
})
