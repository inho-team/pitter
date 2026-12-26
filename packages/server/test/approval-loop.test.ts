import { expect, test } from 'vitest'
import { e, flush, n, rig } from './workflow-engine-rig.js'

test.each(['action.git', 'action.pr', 'action.shell'] as const)(
  '%s must wait for a person before dispatch',
  async (kind) => {
    const r = rig()
    const id = r.add(
      [n('a', 'trigger.manual'), n('b', kind, { who: 'm1', command: 'deploy production' })],
      [e('a', 'b')],
    )
    r.engine.start(id)
    await flush()
    expect(r.sent).toEqual([])
    expect(r.runs()[0]?.status).toBe('waiting')
  },
)

test('HTTP preview binds destination and body, rejection and cancellation do not send', async () => {
  const r = rig()
  const url = 'https://example.invalid/secret'
  const id = r.add([n('a', 'trigger.manual'), n('b', 'action.http', { url })], [e('a', 'b')])
  r.engine.start(id)
  await flush()
  const request = r.approvals.preview(r.requests[0]!, 'phone')!
  expect(request).toMatchObject({ target: url, risk: 'external' })
  expect(request.impact).toContain('workflow')
  expect(r.post).not.toHaveBeenCalled()
  await r.approvals.decide(request.id, 'phone', { token: request.token!, digest: request.digest, decision: 'deny' })
  await flush()
  expect(r.runs()[0]?.status).toBe('failed')
  r.engine.start(id)
  await flush()
  r.engine.cancel(r.runs().find((x) => x.status === 'waiting')!.id)
  await flush()
  expect(r.approvals.preview(r.requests[1]!, 'phone')?.state).toBe('stale')
  expect(r.post).not.toHaveBeenCalled()
})
