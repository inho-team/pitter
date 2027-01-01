import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { fuzz, type QaCheckFinding } from '../src/index.js'

const problem = (rule: string): QaCheckFinding => ({
  severity: 'P1',
  category: 'stress',
  rule,
  where: 'tabs',
  expected: 'One tab',
  actual: 'Two tabs',
})
const words = fc.array(fc.constantFrom('open', 'close', 'type', 'wait'), { maxLength: 30 })
const count = (steps: string[], word: string) => steps.filter((step) => step === word).length

test('shortens a failing sequence, and the seed and path replay the short one at once', async () => {
  const attempt = async (steps: string[]) => ({
    findings: count(steps, 'open') > 1 ? [problem('duplicate')] : [],
    steps,
  })
  const { failure } = await fuzz(words, attempt, { seed: 7, limitMs: 10_000 })
  expect(failure).toMatchObject({ findings: [{ rule: 'duplicate' }], steps: ['open', 'open'] })

  let runs = 0
  const counted = (steps: string[]) => (runs++, attempt(steps))
  const again = await fuzz(words, counted, { seed: 7, path: failure!.path, limitMs: 10_000 })
  expect(again.failure?.steps).toEqual(['open', 'open'])
  expect(runs).toBeLessThan(10)
})

test('does not move on to another problem while shortening', async () => {
  // Every long sequence has the first problem, and every short one has the second.
  const attempt = async (steps: string[]) => ({
    findings: [problem(steps.length > 3 ? 'long' : 'short')],
    steps,
  })
  const long = fc.array(fc.constant('open'), { minLength: 1, maxLength: 30, size: 'max' })
  const { failure } = await fuzz(long, attempt, { seed: 7, limitMs: 10_000 })
  const rule = failure!.findings[0]!.rule
  expect(failure!.steps).toHaveLength(rule === 'long' ? 4 : 1)
})

test('stops when the time is up and says how much it tried', async () => {
  const slow = () =>
    new Promise<{ findings: []; steps: [] }>((done) => setTimeout(done, 5, { findings: [], steps: [] }))
  const started = Date.now()
  const { runs, failure } = await fuzz(words, slow, { seed: 7, limitMs: 200 })
  expect(failure).toBeUndefined()
  expect(runs).toBeGreaterThan(3)
  expect(Date.now() - started).toBeLessThan(5000)
})

test('an error of the harness is not reported as a problem of the app', async () => {
  const crash = () => Promise.reject(new Error('The browser closed'))
  await expect(fuzz(words, crash, { seed: 7, limitMs: 1000 })).rejects.toThrow('The browser closed')
})
