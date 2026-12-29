import { expect, test } from 'vitest'
import { WorktreeLease } from '../src/storage/team-worktrees.js'
import { e, flush, n, rig } from './workflow-engine-rig.js'

test('lease contention is distinct from waiting for the operator in every snapshot of one run', async () => {
  const store = { getSetting: <T>(_key: string, fallback: T) => fallback }
  const first = new WorktreeLease(store, { hostId: 'h', worktreeId: 'wt' })
  const r = rig({ leases: { store } })
  const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
  const request = r.engine.start(id)
  const current = () => r.workflows.run(request)
  expect(current()).toMatchObject({ status: 'waiting', queued: true, steps: { b: 'waiting' } })
  expect(r.sent).toHaveLength(0)
  first.release()
  await flush()
  expect(r.sent).toHaveLength(1)
  expect(current().queued).toBeUndefined()
  expect(current().status).toBe('running')
  r.statuses.set('s-m1', 'attention')
  r.engine.onAgents()
  expect(current().status).toBe('waiting')
  expect(current().queued).toBeUndefined()
  await r.finish('s-m1')
  expect(current().status).toBe('done')
  expect(current().queued).toBeUndefined()
  expect(r.sent).toHaveLength(1)
})
test('a chat step queued behind another run starts once, then reports waiting for a person and completion', async () => {
  const answers = [Promise.withResolvers<string>(), Promise.withResolvers<string>()]
  const handlers: Array<(id: string, waiting: boolean) => void> = []
  const r = rig({
    work: async (_m, _ref, _prompt, _signal, update, _requestId, queue) => {
      const index = handlers.push(update) - 1
      if (index === 0) {
        queue?.(true)
        await Promise.resolve()
        queue?.(false)
      }
      return answers[index]!.promise
    },
  })
  const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1', chatOnly: false })], [e('a', 'b')])
  const wf = r.workflows.workflow(id)
  r.workflows.save(id, { name: wf.name, nodes: wf.nodes, edges: wf.edges, chatRule: 'implement' })
  r.workflows.setOn(id, true)
  const start = () => r.engine.startChat(id, 'Implement', { hostId: 'h', worktreeId: 'wt' })
  const preceding = start(),
    request = start()
  const current = () => r.workflows.run(request)
  expect(r.workflows.run(preceding)).toMatchObject({ queued: true, status: 'waiting' })
  expect(current()).toMatchObject({ queued: true, status: 'waiting' })
  await flush()
  expect(r.workflows.run(preceding).status).toBe('running')
  expect(handlers).toHaveLength(1)
  answers[0]!.resolve('Done')
  await flush()
  expect(handlers).toHaveLength(2)
  handlers[1]!('session', true)
  expect(current()).toMatchObject({ status: 'waiting', sessions: [{ hostId: 'h', sessionId: 'session' }] })
  expect(current().queued).toBeUndefined()
  handlers[1]!('session', false)
  expect(current().status).toBe('running')
  answers[1]!.resolve('Ready')
  await flush()
  expect(current().status).toBe('done')
  expect(current().queued).toBeUndefined()
})
