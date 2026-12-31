import { expect, test } from 'vitest'
import { checkBudget, medians } from '../src/index.js'

test('takes the middle of each metric by itself, so one slow run does not decide', () => {
  expect(
    medians([
      { lcp: 900, cls: 0.3 },
      { lcp: 100, cls: 0 },
      { lcp: 110, cls: 0.1 },
    ]),
  ).toEqual({ lcp: 110, cls: 0.1 })
  expect(medians([{ inp: 10 }, { inp: 1000 }, { inp: 20 }, { inp: 30 }])).toEqual({ inp: 25 })
})

test('reports only what is over its budget, with the number outside the fingerprint', () => {
  const [finding, ...rest] = checkBudget({ lcp: 100, cls: 0.2 }, { lcp: 100, cls: 0.1 }, 'load')
  expect(rest).toEqual([])
  expect(finding).toMatchObject({ category: 'perf', rule: 'cls', where: 'load', actual: '0.2' })
})

test('a metric that was never measured cannot pass', () => {
  expect(() => checkBudget({ lcp: 100 }, { inp: 200 }, 'load')).toThrow('load did not measure inp')
  expect(() => medians([{ inp: 1 }, {}])).toThrow('A run did not report inp')
})
