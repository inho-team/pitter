import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { e, flush, n, rig } from './workflow-engine-rig.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test.each([
  { config: {}, minutes: 30 },
  { config: { timeoutMin: 1 }, minutes: 1 },
  { config: { timeoutMin: 0 }, minutes: 30 },
  { config: { timeoutMin: -1 }, minutes: 30 },
  { config: { timeoutMin: '1e309' }, minutes: 30 },
  { config: { timeoutMin: '2.5' }, minutes: 2.5 },
  { config: { timeoutMin: 240 }, minutes: 240 },
  { config: { timeoutMin: 240.01 }, minutes: 240 },
  { config: { timeoutMin: 241 }, minutes: 240 },
  { config: { timeoutMin: '9999' }, minutes: 240 },
  { config: { timeoutMin: Number.MAX_VALUE }, minutes: 240 },
])('an agent step with $config times out after $minutes minutes', async ({ config, minutes }) => {
  const r = rig()
  r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1', instructions: 'x', ...config })], [e('a', 'b')])
  r.engine.start(r.workflows.list()[0]!.id)
  await flush()
  const deadline = Date.now() + minutes * 60_000
  r.engine.tick(deadline - 1)
  expect(r.runs()[0]).toMatchObject({ status: 'running', steps: { b: 'running' } })
  r.engine.tick(deadline)
  expect(r.runs()[0]).toMatchObject({ status: 'running', steps: { b: 'running' } })
  r.engine.tick(deadline + 1)
  expect(r.runs()[0]).toMatchObject({ status: 'failed', steps: { b: 'failed' } })
})
