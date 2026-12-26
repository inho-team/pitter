import type { Workflow } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
const wf = (over: Partial<Workflow> = {}): Workflow => ({
  id: 'w1',
  scope: 'team',
  ownerId: 't1',
  name: 'Release pipeline',
  on: false,
  nodes: [],
  edges: [],
  updatedAt: 1,
  ...over,
})

test('applies the workflows.changed snapshot and turns workflow.notice into a notice', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  f.emit({ v: 1, type: 'workflows.changed', workflows: [wf()], runs: [] })
  expect(store.get().workflows.map((w) => w.id)).toEqual(['w1'])
  f.emit({ v: 1, type: 'workflow.notice', text: 'v0.3.2 is out' })
  expect(store.get().notices.map((n) => n.message)).toEqual(['v0.3.2 is out'])
})

test("openWorkflow creates the owner's workflow and then opens the editor", async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  await store.openWorkflow('member', 'm1')
  expect(f.workflowCalls).toEqual(['ensure:member:m1'])
  const id = store.get().workflows[0]!.id
  expect(store.get().editor).toEqual({ workflowId: id })
  store.closeWorkflow()
  expect(store.get().editor).toBeNull()
})

test('save, turn on, run, decide and cancel call the server and apply the returned snapshot', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  await flush()
  await store.ensureWorkflow('team', 't1')
  const id = store.get().workflows[0]!.id
  await store.saveWorkflow(id, { name: 'Mine', nodes: [], edges: [] })
  expect(store.get().workflows[0]!.name).toBe('Mine')
  await store.setWorkflowOn(id, true)
  await store.runWorkflow(id)
  await store.decideRun('r1', 'Approve')
  await store.cancelRun('r1')
  expect(f.workflowCalls.slice(1)).toEqual([
    `save:${id}`,
    `on:${id}:true`,
    `run:${id}`,
    'decide:r1:Approve',
    'cancel:r1',
  ])
})

test('reports a failure and rethrows it', async () => {
  const f = fakeClient()
  f.workflowFail.error = new Error('A node cannot run yet: p1(trigger.pr)')
  const store = createPitterStore(f.client)
  await expect(store.setWorkflowOn('w1', true)).rejects.toThrow(/p1/)
  expect(store.get().notices.at(-1)?.message).toContain('p1')
})

test('alert reaches onAlert subscribers', () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  const got: string[] = []
  const off = store.onAlert((a) => got.push(`${a.kind}:${a.name}`))
  f.emit({ v: 1, type: 'alert', alert: { kind: 'needsYou', name: 'Seoha', tag: 's' } })
  off()
  f.emit({ v: 1, type: 'alert', alert: { kind: 'workDone', name: 'Seoha', tag: 's' } })
  expect(got).toEqual(['needsYou:Seoha'])
})

test('DAG actions keep the thread run selected while applying workflow snapshots', async () => {
  const f = fakeClient()
  const run: import('@pitter/protocol').DagRun = {
    id: 'dag1',
    workflowId: 'w1',
    number: 1,
    trigger: 'DAG',
    ticketId: null,
    status: 'waiting',
    steps: {},
    startedAt: 1,
    kind: 'dag',
    phase: 'draft',
    tasks: [],
    waves: [],
    verify: true,
    brief: 'Check',
  }
  f.client.workflows.dag = {
    plan: async () => ({ workflows: [wf()], runs: [run] }),
    act: async () => ({ workflows: [wf()], runs: [{ ...run, phase: 'tasks' as const, status: 'running' }] }),
  }
  const store = createPitterStore(f.client)
  const id = await store.dag!.plan('w1', 'Check')
  expect(id).toBe('dag1')
  store.selectProcess('w1', id)
  await store.dag!.act('dag1', {
    action: 'start',
    tasks: [{ id: 'a', title: 'Check', prompt: 'Check', dependsOn: [] }],
    space: { hostId: 'h', worktreeId: 't' },
  })
  expect(store.get().editor).toEqual({ workflowId: 'w1', runId: 'dag1' })
  expect(store.get().runs[0]?.status).toBe('running')
})
