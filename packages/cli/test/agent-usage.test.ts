import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'
test('usage reports and optional budgets validate periods and amounts before calling the local server', async () => {
  const r = rig({ reply: { result: {} } })
  expect(await run(['usage', 'report', '--period', 'month', '--date', '2026-02-01'], r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({ op: 'report', period: 'month', date: '2026-02-01' })
  expect(
    await run(['usage', 'budget', '--period', 'day', '--estimate-cents', '20', '--limit-cents', '100'], r.io),
  ).toBe(0)
  expect(r.calls[1]?.body).toEqual({ op: 'budget', period: 'day', estimateCents: 20, limitCents: 100 })
  expect(await run(['usage', 'budget', '--period', 'day', '--estimate-cents', '0', '--limit-cents', '100'], r.io)).toBe(
    2,
  )
  expect(await run(['usage', 'report', '--date', '2026-02-31'], r.io)).toBe(2)
  expect(await run(['usage', 'disable'], r.io)).toBe(0)
  expect(r.calls).toHaveLength(3)
})

test('session spending limits never select a calendar window', async () => {
  const r = rig({ reply: { result: {} } })
  expect(
    await run(['usage', 'budget', '--period', 'session', '--estimate-cents', '3', '--limit-cents', '100'], r.io),
  ).toBe(0)
  expect(r.calls[0]?.body).toMatchObject({ period: 'session', limitCents: 100 })
})
