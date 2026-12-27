import { AgentRelay } from '../src/agents/agent-relay.js'
import { fakeOrca } from './fake-orca.js'
import { Hono } from 'hono'
import { QuestionGone } from '@pitter/core-runtime/errors'
import { expect, test, vi } from 'vitest'
import { mountReplyRoute } from '../src/agents/reply-route.js'

test('notification replies require a token, accept only answers and reject stale revisions without retrying', async () => {
  const app = new Hono()
  const respond = vi.fn(async () => {})
  mountReplyRoute(app, { respond })
  const reply = { v: 1, type: 'agent.approve', hostId: 'h', sessionId: 's', itemId: 'i', revision: 2, optionId: 'yes' }
  const post = (body: unknown, authorization = 'Bearer test') =>
    app.request('/api/v1/push/app/reply', {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  expect((await post(reply, '')).status).toBe(401)
  expect((await post({ ...reply, type: 'agent.stop' })).status).toBe(400)
  expect(respond).not.toHaveBeenCalled()
  expect((await post(reply)).status).toBe(200)
  expect(respond).toHaveBeenCalledWith(reply, true)
  respond.mockRejectedValueOnce(new QuestionGone())
  const gone = await post({
    v: 1,
    type: 'agent.answer',
    hostId: 'h',
    sessionId: 's',
    itemId: 'q',
    revision: 1,
    reqId: 'r',
    answers: [{ questionId: 'q1', optionIds: ['x'] }],
  })
  expect(gone.status).toBe(409)
  expect(await gone.json()).toMatchObject({ code: 'request_gone' })
  expect(respond).toHaveBeenCalledTimes(2)
})

test.each([
  { type: 'agent.approve', optionId: 'yes' },
  { type: 'agent.answer', answers: [{ questionId: 'q', optionIds: ['x'] }] },
])('a late $type notification is gone after handoff, even without cached items', async (action) => {
  const fake = fakeOrca()
  const relay = new AgentRelay({
    deps: fake.deps,
    connection: () => ({}),
    capabilities: () => [],
    clientId: 'test',
    log: () => {},
  })
  const app = new Hono()
  mountReplyRoute(app, relay)
  const post = () =>
    app.request('/api/v1/push/app/reply', {
      method: 'POST',
      headers: { authorization: 'Bearer test', 'content-type': 'application/json' },
      body: JSON.stringify({
        v: 1,
        reqId: 'notification',
        hostId: 'h',
        sessionId: 's',
        itemId: 'i',
        revision: 1,
        ...action,
      }),
    })
  const release = relay.handoffs.reserve('h', 's')
  expect((await post()).status).toBe(500)
  release?.()
  relay.handoffs.record('h', {
    from: { sessionId: 's', agent: 'claude' },
    to: { sessionId: 'next', agent: 'codex' },
    at: 1,
    strategy: 'budgeted',
    turns: 1,
    tools: 0,
    omitted: { turns: 0, tools: 0, bytes: 0 },
    edited: false,
  })
  const stale = await post()
  expect(stale.status).toBe(409)
  expect(await stale.json()).toMatchObject({ code: 'request_gone' })
  expect(() => relay.handoffs.writable('h', 's')).toThrow('read-only')
  expect(fake.agentCalls).toHaveLength(0)
})
