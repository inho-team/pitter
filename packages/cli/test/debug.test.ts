import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, TOKEN } from './helpers.js'

const project = 'id::/project folder'
const id = 'run1'
const state = {
  id,
  generation: 0,
  phase: 'paused',
  frames: [{ name: 'main', file: 'app.js', line: 3, locals: { n: '2' } }],
}
const profile = { id: 'node', digest: 'version' }
const replacement = { oldText: 'key = title\n', newText: 'key = id\n' }

test.each([
  { args: ['list', project], body: { op: 'list', project }, reply: { profiles: [profile], runs: [state] } },
  {
    args: ['start', project, 'node', 'version', '--parent', id, '--file', 'app.js', '--line', '3'],
    body: {
      op: 'start',
      project,
      profile: 'node',
      digest: 'version',
      parent: id,
      breakpoint: { file: 'app.js', line: 3 },
    },
    reply: { run: state },
  },
  {
    args: ['read', project, id, '--after', '15'],
    body: { op: 'read', project, id, after: 15 },
    reply: { run: state, lines: [{ seq: 18, text: 'failed', channel: 'stderr' }], gap: true },
  },
  {
    args: ['control', project, id, '0', 'next'],
    body: { op: 'control', project, id, generation: 0, action: 'next' },
    reply: { run: state },
  },
  {
    args: ['source', project, id, 'app.js', '3'],
    body: { op: 'source', project, id, file: 'app.js', line: 3 },
    reply: { source: { file: 'app.js', first: 1, lines: ['key = title'], digest: 'file' } },
  },
  {
    args: ['patch', project, id, 'app.js', 'file'],
    body: { op: 'patch', project, id, file: 'app.js', digest: 'file', ...replacement },
    reply: { run: state },
  },
  {
    args: ['network', 'page1', 'read'],
    body: { op: 'network', page: 'page1', action: 'read' },
    reply: {
      active: true,
      network: [{ method: 'GET', origin: 'https://example.com', status: 200, durationMs: 30, traceId: 't' }],
    },
  },
])('debug $body.op uses the local bearer and preserves evidence', async ({ args, body, reply }) => {
  const r = rig({ reply, stdin: JSON.stringify(replacement) })
  expect(await run(['debug', ...args], r.io)).toBe(0)
  expect(r.calls).toEqual([
    { method: 'POST', url: expect.stringMatching(/\/cli\/v1\/debug$/), auth: 'Bearer ' + TOKEN, body },
  ])
  expect(JSON.parse(r.out())).toEqual(reply)
})

test.each([
  ['start', project, 'profile', 'digest', '--line', '1'],
  ['read', project, id, '--after', ''],
  ['control', project, id, '1.5', 'stop'],
  ['control', project, id, '1', 'eval'],
  ['source', project, id, 'app.js', '0'],
  ['patch', project, id, 'app.js', 'digest'],
  ['network', 'page', 'attach'],
])('rejects invalid debug %s without sending it', async (...argv) => {
  const r = rig({ stdin: JSON.stringify({ ...replacement, project: 'other' }) })
  expect(await run(['debug', ...argv], r.io)).toBe(2)
  expect(r.calls).toHaveLength(0)
  expect(r.err()).not.toContain('key = title')
})

test('debug never sends remote requests or retries a denied launch', async () => {
  const r = rig({ status: 403, reply: { code: 'forbidden', message: 'Approval declined.' } })
  const argv = ['debug', 'start', project, 'node', 'version']
  expect(await run(argv, r.io)).toBe(1)
  expect(r.err()).toContain('Approval declined.')
  r.io.env.PITTER_CONNECTION = 'remote'
  expect(await run(argv, r.io)).toBe(1)
  expect(r.calls).toHaveLength(1)
})
