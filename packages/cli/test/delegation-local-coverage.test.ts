import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { run } from '../src/run.js'
import { REQUEST, rig } from './helpers.js'

const me = 'local-chat'
const stdin = 'The release check passed.'

function caller(input: string, reply: unknown) {
  const r = rig({ me, stdin: input, reply })
  onTestFinished(() => rmSync(r.dir, { force: true, recursive: true }))
  r.io.cwd = r.dir
  return r
}

function team() {
  const r = caller(stdin, { result: { id: REQUEST } })
  const path = join(r.dir, 'cli.json')
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), agentTeam: true }))
  return r
}

test('the local chat is the caller for each shared task transition, including a release without a result', async () => {
  const r = team()
  const task = (...args: string[]) => run(['agent-team', 'task', ...args], r.io)
  expect(await task('create', REQUEST, '--title', 'Check release', '--body-file', '-')).toBe(0)
  expect(await task('list', REQUEST)).toBe(0)
  expect(await task('claim', REQUEST, '1')).toBe(0)
  expect(await task('update', REQUEST, '1', 'released')).toBe(0)
  expect(await task('claim', REQUEST, '1')).toBe(0)
  expect(await task('update', REQUEST, '1', 'done', '--body-file', '-')).toBe(0)
  expect(r.calls.map((c) => c.body)).toEqual(
    [
      { op: 'create', title: 'Check release', body: stdin },
      { op: 'list' },
      { op: 'claim', task: 1 },
      { op: 'update', task: 1, state: 'released' },
      { op: 'claim', task: 1 },
      { op: 'update', task: 1, state: 'done', result: stdin },
    ].map((action) => ({ me, action: { id: REQUEST, ...action } })),
  )
})

test.each([
  { args: ['current'], action: { op: 'current' } },
  { args: ['inbox', REQUEST], action: { op: 'inbox', id: REQUEST } },
  { args: ['ack', REQUEST, '1'], action: { op: 'ack', id: REQUEST, seq: 1 } },
  { args: ['accept', REQUEST], action: { op: 'answer', id: REQUEST, accept: true } },
  { args: ['decline', REQUEST], action: { op: 'answer', id: REQUEST, accept: false } },
  { args: ['wrap', REQUEST], action: { op: 'wrap', id: REQUEST } },
  { args: ['stop', REQUEST], action: { op: 'stop', id: REQUEST } },
])('agent-team $args sends only the caller and requested action', async ({ args, action }) => {
  const r = team()
  expect(await run(['agent-team', ...args], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: expect.stringMatching(/\/agent-team$/) }])
  expect(r.calls[0]?.body).toEqual({ me, action })
  expect(JSON.parse(r.out())).toEqual({ id: REQUEST })
})

test.each([
  ['ack', REQUEST, '0'],
  ['task', 'claim', REQUEST, '1.5'],
  ['task', 'update', REQUEST, '1', 'pending'],
  ['task', 'create', REQUEST, '--title', ' ', '--body-file', '-'],
  ['task', 'delete', REQUEST],
  ['accept', 'invalid-run'],
  ['cancel', REQUEST],
])('invalid team arguments %j fail before reaching the server', async (...args) => {
  const r = team()
  expect(await run(['agent-team', ...args], r.io)).toBe(2)
  expect(r.calls).toEqual([])
})

test('a mixed batch resolves guides and missing plans locally, forwarding only the workspace lookup with its caller', async () => {
  const lookup = { cmd: 'worktree current', id: 'folder' }
  const ops = [
    { cmd: 'skills get', args: { name: 'pitter-team' } },
    lookup,
    { cmd: 'skills get', args: { name: 'unknown-guide' } },
    { cmd: 'plan show', args: { slug: 'missing' } },
  ]
  const remote = { id: 'folder', ok: true, data: { worktreeId: 'w' } }
  const r = caller(JSON.stringify({ ops }), { ok: true, results: [remote], cut: true })
  expect(await run(['batch', '--json'], r.io)).toBe(0)
  expect(r.calls).toHaveLength(1)
  expect(r.calls[0]?.body).toEqual({ me, ops: [lookup], here: { cwd: r.dir, real: realpathSync.native(r.dir) } })
  expect(JSON.parse(r.out())).toMatchObject({
    cut: true,
    results: [
      { id: 0, ok: true, data: expect.stringContaining('agent-team') },
      { id: 2, ok: false, error: { code: 'not_found' } },
      { id: 3, ok: false, error: { code: 'bad_request' } },
      remote,
    ],
  })
})

test('a malformed batch never sends partial work', async () => {
  const r = caller('{"ops":[{"cmd":"worktree current"},', {})
  expect(await run(['batch', '--json'], r.io)).toBe(2)
  expect(r.calls).toEqual([])
})
