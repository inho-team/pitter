import { TicketTaskStore } from '../src/tasks/task-store.js'
import { saved } from './task-watch-fixture.js'
import { tempStore } from './temp-store.js'
import { expect, test, vi } from 'vitest'
import { e, flush, n, rig, team } from './workflow-engine-rig.js'
test.each([true, false])('automatic ticket transitions can be configured (%s)', async (autoTransition) => {
  const r = rig()
  r.add(
    [
      n('a', 'trigger.ticket', { event: 'created', autoTransition }),
      n('b', 'agent.assign', { who: 'm1', instructions: 'check' }),
    ],
    [e('a', 'b')],
  )
  r.fire({ kind: 'created', ticket: r.ticket() })
  await flush()
  expect(r.tickets.get('k1')?.status).toBe(autoTransition ? 'progress' : 'todo')
  await r.finish('s-m1')
  expect(r.tickets.get('k1')?.status).toBe(autoTransition ? 'review' : 'todo')
})

test('failure preserves progress and adds a single comment without raw output', async () => {
  const comment = vi.fn()
  const r = rig({ teams: [team({ defaultSpace: null })], comment })
  r.add(
    [n('a', 'trigger.ticket', { event: 'created' }), n('b', 'agent.assign', { who: 'm1', instructions: 'check' })],
    [e('a', 'b')],
  )
  r.fire({ kind: 'created', ticket: r.ticket() })
  await flush()
  expect(r.runs()[0]?.status).toBe('failed')
  expect(r.tickets.get('k1')?.status).toBe('progress')
  expect(comment).toHaveBeenCalledTimes(1)
  expect(comment).toHaveBeenCalledWith('k1', expect.stringContaining('failed'), 'Pitter')
})
test('automatic transitions never reopen completed work', () => {
  const r = rig()
  r.add([n('a', 'trigger.ticket', { event: 'created' })], [])
  r.fire({ kind: 'created', ticket: r.ticket({ status: 'done' }) })
  expect(r.patches).toEqual([])
})

test.each([true, false])('canceling twice preserves status and respects autoTransition=%s', async (autoTransition) => {
  const comment = vi.fn()
  const r = rig({ comment })
  r.add(
    [
      n('a', 'trigger.ticket', { event: 'created', autoTransition }),
      n('b', 'agent.assign', { who: 'm1', instructions: 'work' }),
    ],
    [e('a', 'b')],
  )
  r.fire({ kind: 'created', ticket: r.ticket() })
  await flush()
  const id = r.runs()[0]!.id
  r.engine.cancel(id)
  r.engine.cancel(id)
  await r.finish('s-m1')
  expect(r.tickets.get('k1')?.status).toBe(autoTransition ? 'progress' : 'todo')
  expect(comment.mock.calls).toEqual(autoTransition ? [['k1', 'Work was canceled.', 'Pitter']] : [])
})

test('ticket notifications observe saved transitions and ignore metadata edits', () => {
  const tasks = new TicketTaskStore(tempStore())
  const states: string[] = []
  tasks.onTicketState = (task) => states.push(tasks.get(task.id)!.state)
  const t = saved({ ticket: 'PIT-7' })
  tasks.save(t)
  tasks.update(t.id, { title: 'Edited' })
  tasks.update(t.id, { state: 'halted' })
  tasks.save(saved({ id: 'other' }))
  expect(states).toEqual(['working', 'halted'])
})
