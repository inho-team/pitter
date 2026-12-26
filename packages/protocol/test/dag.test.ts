import { expect, test } from 'vitest'
import { DagPlan, dagWaves } from '../src/workflow.js'
const task = (id: string, ...dependsOn: string[]) => ({ id, title: id, prompt: id, dependsOn })
test('orders dependencies independently of input order', () => {
  expect(dagWaves(DagPlan.parse([task('join', 'a', 'b'), task('a'), task('b')]))).toEqual([['a', 'b'], ['join']])
})
const roots = Array.from({ length: 12 }, (_, i) => task(String(i)))
test.each(
  [
    [task('a', 'a')],
    [task('a', 'b'), task('b', 'a')],
    [task('a', 'unknown')],
    [task('a'), task('a')],
    Array.from({ length: 25 }, (_, i) => task(String(i))),
    Array.from({ length: 9 }, (_, i) => (i ? task(String(i), String(i - 1)) : task('0'))),
    [...roots, ...roots.map((r) => task('x' + r.id, ...roots.map((t) => t.id)))],
  ].map((tasks) => ({ tasks })),
)('rejects invalid dependency graphs', ({ tasks }) => expect(DagPlan.safeParse(tasks).success).toBe(false))
