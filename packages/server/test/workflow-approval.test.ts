import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { e, flush, n, rig } from './workflow-engine-rig.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

async function pending() {
  const r = rig()
  const id = r.add(
    [
      n('a', 'trigger.manual'),
      n('b', 'agent.assign', { who: 'm2', instructions: 'Prepare the change' }),
      n('c', 'action.git'),
    ],
    [e('a', 'b'), e('b', 'c')],
  )
  r.engine.start(id)
  await flush()
  await r.finish('s-m2')
  expect(r.sent).toHaveLength(1)
  const request = r.requests[0]!
  expect(r.approvals.preview(request, 'phone')).toMatchObject({ quick: true, state: 'pending', risk: 'irreversible' })
  return { r, request }
}

test.each(['moved', undefined])('a phone decision is stale if the chat workspace becomes %s', async (next) => {
  const { r, request } = await pending()
  r.worktree.mockReturnValue(next)
  await r.approve()
  expect(r.approvals.preview(request, 'phone')?.state).toBe('stale')
  expect(r.sent).toHaveLength(1)
  expect(r.runs()[0]?.steps.c).toBe('failed')
})

test('an unchanged chat can receive the approved Git action once', async () => {
  const { r, request } = await pending()
  await r.approve()
  expect(r.approvals.preview(request, 'phone')?.state).toBe('approved')
  expect(r.sent).toHaveLength(2)
  expect(r.sent[1]?.open).toMatchObject({ sessionId: 's-m2', worktreeId: 'wt' })
})

test('moving a chat during the asynchronous Git snapshot invalidates the decision', async () => {
  const { r, request } = await pending()
  const deciding = r.approve()
  r.worktree.mockReturnValue('another')
  await deciding
  expect(r.approvals.preview(request, 'phone')?.state).toBe('stale')
  expect(r.sent).toHaveLength(1)
})

test('moving a chat after approval but before dispatch blocks delivery', async () => {
  const { r } = await pending()
  const stop = r.approvals.watch((requests) => {
    if (requests.some((request) => request.state === 'approved')) r.worktree.mockReturnValue('another')
  })
  await r.approve()
  stop()
  expect(r.sent).toHaveLength(1)
  expect(r.runs()[0]?.steps.c).toBe('failed')
})
