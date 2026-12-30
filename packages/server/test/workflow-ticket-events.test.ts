import { expect, test, vi } from 'vitest'
import { e, n, rig } from './workflow-engine-rig.js'

function setup() {
  const r = rig()
  const trigger = () => n('start', 'trigger.ticket', { event: 'created', autoTransition: false })
  r.add([trigger()], [])
  r.add([trigger()], [], 'member', 'm1')
  const event = { kind: 'created' as const, ticket: r.ticket() }
  return { ...r, event }
}

test('all matching runs retain the ticket and the last successful run is the shortcut', () => {
  const r = setup()
  const id = r.fire(r.event)
  expect(r.runs()).toHaveLength(2)
  expect(r.runs().every((run) => run.ticketId === r.event.ticket.id)).toBe(true)
  expect(r.runs().find((run) => run.id === id)?.workflowId).toBe(r.workflows.list().at(-1)!.id)
})

test.each(['same', 'different'])('a running workflow skips another event for the %s ticket', (which) => {
  const r = rig()
  const start = n('start', 'trigger.ticket', { event: 'created', autoTransition: false })
  const nodes = [start, n('check', 'human.check', { prompt: 'Continue?' })]
  const edges = [e('start', 'check')]
  r.add(nodes, edges)
  r.add(nodes, edges, 'member', 'm1')
  const ticket = r.ticket()
  r.fire({ kind: 'created', ticket })
  const initial = r.runs()
  expect(initial).toHaveLength(2)
  const next = { kind: 'created' as const, ticket: which === 'same' ? ticket : r.ticket({ id: 'k2', number: 8 }) }
  expect(r.fire(next)).toBeNull()
  expect(r.runs()).toEqual(initial)

  const first = r.workflows.list()[0]!.id
  r.engine.cancel(initial.find((run) => run.workflowId === first)!.id)
  const id = r.fire(next)
  expect(r.runs()).toHaveLength(3)
  expect(r.runs().find((run) => run.id === id)).toMatchObject({ workflowId: first, ticketId: next.ticket.id })
})

test.each([0, 1])('failure starting workflow %i leaves the other match linked', (failed) => {
  const r = setup()
  const list = r.workflows.list()
  const next = r.workflows.nextRunNumber.bind(r.workflows)
  vi.spyOn(r.workflows, 'nextRunNumber').mockImplementation((id) => {
    if (id === list[failed]!.id) throw new Error('unavailable')
    return next(id)
  })
  const id = r.fire(r.event)
  expect(r.runs()).toMatchObject([{ id, ticketId: r.event.ticket.id, workflowId: list[1 - failed]!.id }])
})

test('failed matches are distinct from no match so automatic pickup cannot bypass a workflow', () => {
  const r = setup()
  vi.spyOn(r.workflows, 'nextRunNumber').mockImplementation(() => {
    throw new Error('unavailable')
  })
  expect(r.fire(r.event)).toBeNull()
  expect(r.fire({ ...r.event, kind: 'status' })).toBeUndefined()
  expect(r.runs()).toEqual([])
})
