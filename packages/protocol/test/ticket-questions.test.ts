import { expect, test } from 'vitest'
import { TicketDecisions } from '../src/ticket.js'
test('question bounds and unique choices', () => {
  const build = (count: number, width: number, n: number) =>
    Array.from({ length: count }, (_, i) => ({
      prompt: String(i).padEnd(width, 'x'),
      options: Array.from({ length: n }, (_, j) => ({ label: String(j) })),
    }))
  expect(TicketDecisions.safeParse(build(5, 99, 8)).success).toBe(true)
  for (const d of [
    [],
    build(6, 2, 1),
    build(1, 141, 0),
    build(5, 100, 0),
    build(1, 5, 9),
    [{ prompt: 'x', options: [{ label: 'A' }, { label: 'A' }] }],
    [{ prompt: 'a\nb', options: [] }],
  ]) {
    expect(TicketDecisions.safeParse(d).success).toBe(false)
  }
})
