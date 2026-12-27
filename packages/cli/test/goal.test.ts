import { test, expect } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

test('a refused completion is a usage error with the evidence reason', async () => {
  const r = rig({ status: 400, reply: { code: 'bad_request', message: 'Add evidence before marking this step done.' } })
  expect(await run(['goal', 'step', 'g1', '1', '--status', 'done'], r.io)).toBe(2)
  expect(r.err()).toContain('Add evidence')
})
test('resume is a GET and never writes feedback into the goal', async () => {
  const r = rig({ reply: { markdown: '# Brief' } })
  expect(await run(['goal', 'resume', 'g1'], r.io)).toBe(0)
  expect(r.out()).toContain('Brief')
  expect(r.calls[0]).toMatchObject({ method: 'GET', url: expect.stringContaining('/goals/g1/resume') })
})

test('a Markdown stdin draft creates numbered work owned by the chosen member', async () => {
  const r = rig({
    stdin: '# Test\n## Acceptance\n- Valid\n## Steps\n1. Check',
    reply: {
      id: 'g1',
      title: 'Test',
      acceptance: ['Valid'],
      status: 'active',
      owner: { memberId: 'm' },
      steps: [{ id: 'one', title: 'Check', n: 1, status: 'pending', evidence: [] }],
      createdAt: 1,
      updatedAt: 1,
    },
  })
  expect(
    await run(['goal', 'start', '--file', '-', '--member', 'm', '--worktree', 'w', '--ticket', 'PIT-3'], r.io),
  ).toBe(0)
  expect(r.calls[0]?.body).toEqual({
    title: 'Test',
    acceptance: ['Valid'],
    steps: ['Check'],
    owner: { memberId: 'm' },
    worktreeId: 'w',
    ticket: 'PIT-3',
  })
  expect(r.out()).toContain('1. [pending] Check')
})
