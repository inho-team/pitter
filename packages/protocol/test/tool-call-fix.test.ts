import { expect, test } from 'vitest'
import { cliRisk, optionFix, fixMcp, boundedBatch, BatchPlan } from '../src/index.js'

test('reports the unique closest spelling but never rewrites a protected option', () => {
  expect(optionFix('--worktre', ['--worktree', '--host'])).toEqual({ expected: ['--worktree'], fix: undefined })
  expect(optionFix('--josn', ['--json', '--host']).fix).toMatchObject({ distance: 1, to: '--json' })
  expect(optionFix('--cat', ['--car', '--cap'])).toEqual({ expected: ['--car', '--cap'], fix: undefined })
  expect(optionFix('--unrelated', ['--json']).expected).toEqual([])
  for (const name of [
    'id',
    'uuid',
    'requestId',
    'taskID',
    'sessionId',
    'worktreeID',
    'agent',
    'model',
    'effort',
    'host',
    'permissionMode',
    'permission',
    'file',
    'out',
    'scope',
    'retry',
    'body-file',
  ]) {
    expect(optionFix('--' + name.toUpperCase() + '_', ['--' + name]).fix).toBeUndefined()
  }
})
test('MCP corrections preserve protected keys, collisions and IDs', () => {
  const schema = {
    type: 'object',
    properties: {
      taskId: { type: 'string' },
      title: { type: 'string' },
      createdAt: { type: 'integer' },
      constraints: { type: 'array' },
    },
    required: ['title'],
  }
  const input = { taskId: 123, Title: 5, createdAt: ' 42 ', constraints: null }
  const r = fixMcp(input, schema)
  expect(r.value).toEqual({ taskId: 123, title: '5', createdAt: 42 })
  expect(input).toHaveProperty('Title', 5)
  expect(fixMcp({ title: 'a', Title: 'b', TASKID: 'x' }, schema).fixes).toEqual([])
})
test('unknown commands and high-risk switches fail closed', () => {
  expect(cliRisk('future command')).toBe('irreversible')
  expect(cliRisk('plan run', ['--ship'])).toBe('irreversible')
  expect(cliRisk('plan run', ['--approve-merge=sha'])).toBe('irreversible')
  expect(cliRisk('task send', ['tk_1', '--interrupt'])).toBe('irreversible')
  expect(cliRisk('task send', ['tk_1'])).toBe('change')
  expect(cliRisk('goal show')).toBe('read')
  expect(cliRisk('goal resume')).toBe('read')
  expect(cliRisk('goal verify')).toBe('change')
})
test('bounds the encoded JSON including multibyte text and keeps small siblings', () => {
  expect(BatchPlan.safeParse({ ops: Array(33).fill({ cmd: 'host list' }) }).success).toBe(false)
  const reply = boundedBatch([
    { id: 0, ok: true, data: '가'.repeat(100000) },
    { id: 1, ok: true, data: 'small' },
  ])
  expect(reply.cut).toBe(true)
  expect(reply.results).toEqual([{ id: 1, ok: true, data: 'small' }])
  expect(Buffer.byteLength(JSON.stringify(reply) + '\n')).toBeLessThanOrEqual(256 * 1024)
})
