import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { REQUEST, rig } from './helpers.js'

test('agent teams are absent until explicitly enabled and start with bounded settings', async () => {
  const r = rig({ me: 'lead', reply: { result: { id: REQUEST } } })
  const command = ['agent-team', 'start', '--member', 'a', '--member', 'b', '--minutes', '15']
  expect(await run(command, r.io)).toBe(2)
  expect(r.calls).toHaveLength(0)
  const file = join(r.dir, 'cli.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), agentTeam: true }))
  expect(await run(command, r.io)).toBe(0)
  expect(r.calls[0]?.body).toMatchObject({
    me: 'lead',
    action: { op: 'start', members: ['a', 'b'], limits: { maxWallClockMinutes: 15, maxMemberTurns: 100 } },
  })
  expect(await run([...command, '--turns', '101'], r.io)).toBe(2)
  expect(r.calls).toHaveLength(1)
})

test('team commands pass only session-bound messages and block plan delivery for participants', async () => {
  const r = rig({ me: 's1', stdin: 'Contract update', reply: { result: { id: REQUEST } } })
  const file = join(r.dir, 'cli.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), agentTeam: true }))
  expect(await run(['agent-team', 'send', REQUEST, '--to', '@lead', '--body-file', '-'], r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({
    me: 's1',
    action: { op: 'send', id: REQUEST, to: '@lead', body: 'Contract update' },
  })
  expect(await run(['plan', 'run', 'sample', '--ship'], r.io)).toBe(1)
  expect(r.err()).toMatch(/team run/i)
})

test.each([
  ['worktree', 'sweep', '--apply'],
  ['worktree-sweep', '--apply'],
  ['tool', 'run', 'fixture'],
  ['terminal', 'create', '--worktree', 'w', '--command', 'git merge topic'],
  ['terminal', 'send', 'shell', '--text', 'git push origin HEAD:main', '--enter'],
  ['session', 'stop', 'other'],
  ['session', 'close', 'other', '--stop'],
  ['task', 'stop', 'tk_fixture'],
  ['task', 'gate', 'tk_fixture', '--answer', 'continue'],
])('team participants cannot dispatch through %s %s', async (...argv) => {
  const r = rig({ me: 's1', reply: { result: { id: REQUEST } } })
  const file = join(r.dir, 'cli.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), agentTeam: true }))
  expect(await run(argv, r.io)).toBe(1)
  expect(r.err()).toMatch(/During a team run/)
  expect(r.calls).toHaveLength(1)
})
