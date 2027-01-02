import { test, expect } from 'vitest'
import { rig } from './helpers.js'
import { run } from '../src/run.js'

test('a bot can propose only the requested fields without claiming approval', async () => {
  const r = rig({ reply: { result: { instructions: 'short' } }, stdin: '{"instructions":"short"}' })
  r.io.env.PITTER_AGENT_SESSION_ID = 'chat'
  expect(await run(['settings', 'update', 'bot', 'assistant', '--json'], r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({
    op: 'update',
    target: { kind: 'bot', id: 'assistant' },
    patch: { instructions: 'short' },
  })
  expect(JSON.parse(r.out())).toEqual({ instructions: 'short' })
})
test('project updates require a host and an explicit patch', async () => {
  const r = rig({ reply: { result: {} } })
  for (const argv of [
    ['update', 'bot', 'a'],
    ['show', 'project', 'p'],
    ['update', 'project', 'p', '--host', 'h'],
    ['show', 'awake', 'id'],
  ]) {
    expect(await run(['settings', ...argv], r.io)).toBe(2)
  }
  expect(r.calls).toHaveLength(0)
  expect(await run(['settings', 'show', 'project', 'p', '--host', 'h'], r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({ op: 'show', target: { kind: 'project', id: 'p', host: 'h' } })
})
