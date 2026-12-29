import { expect, test, vi } from 'vitest'
import { n, rig } from './workflow-engine-rig.js'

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
