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
