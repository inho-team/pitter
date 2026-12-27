import { DEFAULT_SETTINGS, type WorkflowRun } from '@pitter/protocol'
import { watchActivity } from '../src/app/attention-ws.js'
import { expect, test, vi } from 'vitest'
import { setup } from './alert-fixture.js'

const run = (over: Partial<Exclude<WorkflowRun, { kind: 'dag' }>>): WorkflowRun => ({
  id: 'r1',
  workflowId: 'w1',
  number: 1,
  trigger: 'Manual',
  ticketId: null,
  status: 'running',
  steps: {},
  startedAt: 1,
  ...over,
})

test('activity keeps only 100 newest records and drops events at thirty days', () => {
  const { a, advance } = setup()
  const start = advance(0)
  for (let i = 0; i < 101; i++) {
    a.onNotice('private message')
    advance(1)
  }
  expect(a.activity.snapshot()).toEqual(Array.from({ length: 100 }, (_, i) => ({ kind: 'phone', at: start + 100 - i })))
  advance(30 * 86400000 - 100)
  expect(a.activity.snapshot()).toHaveLength(99)
  advance(99)
  expect(a.activity.snapshot()).toEqual([])
})

test('activity strips session details and records decisions without request text', () => {
  const { a, advance } = setup()
  const at = advance(0)
  const session = { hostId: 'h', sessionId: 's', itemId: 'private-question', revision: 4 }
  a.onApproval('a', true, session)
  a.activity.decisions([
    {
      id: 'a',
      state: 'denied',
      risk: 'read',
      session,
      target: 'secret',
      summary: 'question',
      impact: 'command',
      digest: 'digest',
      quick: true,
      expiresAt: 10,
    },
  ])
  expect(a.activity.snapshot()).toStrictEqual(
    ['denied', 'approval'].map((kind) => ({ kind, at, hostId: 'h', sessionId: 's', approvalId: 'a' })),
  )
})

test('run endings are recorded once in descending order even when notifications are off', () => {
  const { a, advance } = setup({ notify: { ...DEFAULT_SETTINGS.notify, failed: false } })
  const now = advance(0)
  const runs = (['failed', 'canceled', 'done'] as const).map((status, i) =>
    run({ id: status, status, endedAt: now - 5 + i, error: 'secret' }),
  )
  a.onWorkflows({ workflows: [], runs: [] })
  a.onWorkflows({ workflows: [], runs })
  a.onWorkflows({ workflows: [], runs })
  expect(a.activity.snapshot()).toEqual(
    ['done', 'canceled', 'failed'].map((kind, i) => ({ kind, runId: kind, at: now - 3 - i })),
  )
})

test('activity snapshots apply the phone terminal lock on connect and on updates, then unsubscribe', () => {
  const { a, advance } = setup()
  const at = advance(0)
  const term = { hostId: 'ssh:prod', terminalId: 'ssh:term' }
  a.activity.record('bell', term)
  const send = vi.fn()
  const allows = vi.fn(() => false)
  const stop = watchActivity(a, 'phone', allows, send)
  expect(send).toHaveBeenLastCalledWith({ v: 1, type: 'activity.changed', events: [] })
  expect(allows).toHaveBeenCalledWith('ssh:term', 'phone')
  allows.mockReturnValue(true)
  a.onNotice('private')
  expect(send).toHaveBeenLastCalledWith({
    v: 1,
    type: 'activity.changed',
    events: [
      { kind: 'phone', at },
      { kind: 'bell', at, ...term },
    ],
  })
  stop()
  a.onNotice('private again')
  expect(send).toHaveBeenCalledTimes(2)
})
