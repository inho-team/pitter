import { expect, test } from 'vitest'
import { e, n, rig } from './workflow-engine-rig.js'

test.each([50, 100, 101])('a loop with max %i reaches done after the allowed iterations', (max) => {
  const r = rig()
  const id = r.add(
    [
      n('a', 'trigger.manual'),
      n('l', 'flow.loop', { max }),
      n('body', 'action.notify', { text: 'tick' }),
      n('end', 'action.notify', { text: 'end' }),
    ],
    [e('a', 'l'), e('l', 'body', 'again'), e('body', 'l'), e('l', 'end', 'done')],
  )
  r.engine.start(id)
  expect(r.runs()[0]?.error).toBeUndefined()
  expect(r.runs()[0]?.status).toBe('done')
  expect(r.notices).toEqual([...Array(Math.min(max, 100)).fill('tick'), 'end'])
})

test('three rework rounds can revisit a long path before review passes', async () => {
  let reviews = 0
  const r = rig({
    work: async (m) => {
      if (m.id === 'm1') return 'Fixed'
      return ++reviews <= 3 ? '[수정 1]\nRetry' : '[통과]\nVerified'
    },
  })
  const checks = Array.from({ length: 24 }, (_, i) => n('check' + i, 'agent.assign', { who: 'm1', chatOnly: false }))
  const id = r.add(
    [
      n('start', 'trigger.manual'),
      n('fix', 'agent.assign', { who: 'm1', chatOnly: false }),
      ...checks,
      n('qa', 'agent.assign', { who: 'm2', chatOnly: false, reviewTargets: ['fix'] }),
    ],
    [e('start', 'fix'), ...checks.map((c, i) => e(checks[i - 1]?.id ?? 'fix', c.id)), e('check23', 'qa')],
  )
  r.engine.start(id)
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(r.runs()[0]?.error).toBeUndefined()
  expect(r.runs()[0]?.status).toBe('done')
  expect(r.runs()[0]?.reworks).toHaveLength(3)
  expect(reviews).toBe(4)
})

test('a long synchronous cycle fails at the per-node limit', () => {
  const r = rig()
  const cycle = Array.from({ length: 20 }, (_, i) => n('step' + i, 'action.notify', { text: 'tick' }))
  const id = r.add(
    [n('start', 'trigger.manual'), ...cycle],
    [e('start', 'step0'), ...cycle.map((c, i) => e(c.id, cycle[(i + 1) % cycle.length]!.id))],
  )
  r.engine.start(id)
  expect(r.runs()[0]?.error).toContain('endless loop')
  expect(r.notices).toHaveLength(2000)
})

test('the extra visit for done cannot keep a loop alive indefinitely', () => {
  const r = rig()
  const id = r.add(
    [n('start', 'trigger.manual'), n('loop', 'flow.loop', { max: 100 })],
    [e('start', 'loop'), e('loop', 'loop', 'again'), { ...e('loop', 'loop', 'done'), id: 'back' }],
  )
  r.engine.start(id)
  expect(r.runs()[0]?.status).toBe('failed')
  expect(r.runs()[0]?.error).toContain('101 times (endless loop)')
})

test('synchronous branches finish depth first before the next sibling starts', () => {
  const r = rig()
  const id = r.add(
    [n('start', 'trigger.manual'), ...['a', 'b', 'c'].map((text) => n(text, 'action.notify', { text }))],
    [e('start', 'a'), e('start', 'b'), e('a', 'c')],
  )
  r.engine.start(id)
  expect(r.notices).toEqual(['a', 'c', 'b'])
  expect(r.runs()[0]?.status).toBe('done')
})
