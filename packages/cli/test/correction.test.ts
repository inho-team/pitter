import { CLI_RISK } from '@pitter/protocol'
import { teamHelp } from '../src/agent-team.js'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'vitest'
import { run, USAGE } from '../src/run.js'
import { rig } from './helpers.js'

test('repairs safe read options only and keeps usage concise', async () => {
  const r = rig()
  expect(await run(['host', 'list', '--josn=true'], r.io)).toBe(0)
  expect(r.err()).toContain('corrected:')
  expect(JSON.parse(r.out())).toHaveProperty('hosts')
  expect(r.err()).not.toContain('Usage:')
  const blocked = rig()
  expect(await run(['session', 'list', '--worktre', 'abc'], blocked.io)).toBe(2)
  expect(blocked.err()).toContain('--worktree')
  expect(blocked.calls).toHaveLength(0)
})
test('suggests a quoted retry for changes but never for destructive calls', async () => {
  const r = rig()
  expect(await run(['ticket', 'create', '--titel', 'two words'], r.io)).toBe(2)
  expect(r.err()).toContain("hint: pitter ticket create --title 'two words'")
  expect(r.calls).toHaveLength(0)
  const comment = rig({ stdin: 'review' })
  expect(CLI_RISK['ticket comment']).toBe('change')
  expect(await run(['ticket', 'comment', 'PIT-12', '--body-file', '-', '--josn'], comment.io)).toBe(2)
  expect(comment.calls).toHaveLength(0)
  const stop = rig()
  expect(await run(['session', 'stop', 'abc', '--josn'], stop.io)).toBe(2)
  expect(stop.err()).toContain('--json')
  expect(stop.err()).not.toMatch(/hint:|pitter|corrected/)
  expect(stop.calls).toHaveLength(0)
})
test('usage JSON and help have independent output contracts', async () => {
  const r = rig()
  expect(await run(['session', 'read', 's', '--limit', 'abc', '--error', 'json'], r.io)).toBe(2)
  expect(JSON.parse(r.out()).error).toMatchObject({ code: 'usage', field: '--limit', got: 'abc', fixed: false })
  const h = rig()
  expect(await run(['--help'], h.io)).toBe(0)
  expect(h.out()).toBe(USAGE)
})
test('batch makes one authenticated call and rejects excess operations before transport', async () => {
  const ops = Array.from({ length: 4 }, () => ({ cmd: 'host list' }))
  const reply = { ok: true, results: ops.map((_, id) => ({ id, ok: true, data: { hosts: [] } })) }
  const r = rig({ stdin: JSON.stringify({ ops }), reply })
  expect(await run(['batch', '--json'], r.io)).toBe(0)
  expect(r.calls).toHaveLength(1)
  expect(r.calls[0]?.url).toMatch(/\/cli\/v1\/batch$/)
  expect(JSON.parse(r.out())).toEqual(reply)
  const bad = rig({ stdin: JSON.stringify({ ops: Array(33).fill(ops[0]) }) })
  expect(await run(['batch', '--json'], bad.io)).toBe(2)
  expect(bad.calls).toHaveLength(0)
})

test('every usage variant and team command has an explicit risk', () => {
  for (const line of (USAGE + teamHelp).split('\n')) {
    if (!line.startsWith('  pitter ')) continue
    const [group, command, sub] = line.trim().split(/\s+/).slice(1)
    const prefix =
      ['knowledge refs', 'agent-team task', 'kibitzer lesson'].includes(group + ' ' + command) ||
      (group === 'host' && command === 'forward' && sub === 'list')
    const single = ['worktree-sweep', 'batch', 'update', 'install'].includes(group!)
    for (const action of (prefix ? sub : single ? group : command)!.split('|')) {
      const key = single ? action : prefix ? [group, command, action].join(' ') : group + ' ' + action
      expect(Object.hasOwn(CLI_RISK, key), key).toBe(true)
    }
  }
})
test('local batch reads cannot create a plan directory or dispatch changes', async () => {
  const r = rig({
    stdin: JSON.stringify({
      ops: [
        { cmd: 'plan list' },
        { cmd: 'task drop' },
        { cmd: 'plan run' },
        { cmd: 'skills list', args: { ship: true } },
      ],
    }),
  })
  r.io.cwd = r.dir
  expect(await run(['batch', '--json'], r.io)).toBe(0)
  expect(r.calls).toHaveLength(0)
  expect(existsSync(join(r.dir, '.pitter'))).toBe(false)
  expect(JSON.parse(r.out()).results.map((r: { error?: { code: string } }) => r.error?.code)).toEqual([
    undefined,
    'not_allowed',
    'not_allowed',
    'not_allowed',
  ])
})

test('normalizes case and numeric whitespace only on reads and refuses duplicate rewrites', async () => {
  const read = rig()
  expect(await run(['session', 'read', 's1', '--LIMIT', ' 7 ', '--JSON'], read.io)).toBe(0)
  expect(read.calls[0]?.url).toContain('limit=7')
  const duplicate = rig()
  expect(await run(['session', 'read', 's1', '--limti', '2', '--limit', '4'], duplicate.io)).toBe(2)
  expect(duplicate.calls).toHaveLength(0)
  const wait = rig()
  expect(await run(['session', 'wait', '7d0e1c2a-0000-4000-8000-000000000001', '--timeout', ' 7 '], wait.io)).toBe(2)
  expect(wait.err()).toContain('hint: pitter session wait')
  expect(wait.calls).toHaveLength(0)
})

test('suggests subcommands in JSON and keeps the full help for no command', async () => {
  const r = rig()
  r.io.env.PITTER_ERROR_JSON = '1'
  expect(await run(['ticket', 'lsit'], r.io)).toBe(2)
  expect(JSON.parse(r.out()).error).toMatchObject({ field: 'command', got: 'lsit', expected: ['list'] })
  expect(r.err()).toBe('')
  const empty = rig()
  expect(await run([], empty.io)).toBe(2)
  expect(empty.err()).toBe(USAGE)
})

test('batch reads a file and keeps default indices across local and remote results', async () => {
  const r = rig({ reply: { ok: true, results: [{ id: 1, ok: true, data: { hosts: [] } }] } })
  const file = join(r.dir, 'batch.json')
  writeFileSync(file, JSON.stringify({ ops: [{ cmd: 'skills list' }, { cmd: 'host list' }] }))
  expect(await run(['batch', '--json', '--file', file], r.io)).toBe(0)
  expect(r.calls).toHaveLength(1)
  expect(r.calls[0]?.body).toEqual({ ops: [{ cmd: 'host list', id: 1 }] })
  expect(JSON.parse(r.out()).results).toMatchObject([
    { id: 0, ok: true },
    { id: 1, ok: true },
  ])
})
