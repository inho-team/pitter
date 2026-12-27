import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { REQUEST, rig } from './helpers.js'

test('local lesson commands send scoped, validated requests', async () => {
  const r = rig({ reply: { result: [] } })
  const lesson = ['kibitzer', 'lesson']
  const add = [
    ...lesson,
    'add',
    '--scope',
    'repo',
    '--target',
    'r1',
    '--when',
    'migration',
    '--text',
    'Check rollback coverage',
    '--evidence',
    '#42',
  ]
  expect(await run(add, r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({
    op: 'add',
    scope: 'repo',
    target: 'r1',
    when: 'migration',
    text: 'Check rollback coverage',
    evidence: '#42',
  })
  for (const cmd of [['list'], ['show', REQUEST], ['remove', REQUEST]])
    expect(await run([...lesson, ...cmd], r.io)).toBe(0)
  expect(await run(add.slice(0, -2), r.io)).toBe(2)
  expect(await run([...lesson, 'remove', 'bad'], r.io)).toBe(2)
  expect(r.calls).toHaveLength(4)
})

test('opt-in requires an explicit engine and bounded daily budget', async () => {
  const r = rig({ reply: { result: {} } })
  const enable = ['kibitzer', 'enable', '--engine', 'codex', '--daily-tokens']
  expect(await run([...enable, '0'], r.io)).toBe(2)
  expect(await run([...enable, '10000'], r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({ op: 'enable', engine: 'codex', dailyTokens: 10000 })
  expect(await run(['kibitzer', 'exclude', 'task', 'tk_1'], r.io)).toBe(0)
  expect(r.calls[1]?.body).toEqual({ op: 'exclude', scope: 'task', target: 'tk_1' })
})
