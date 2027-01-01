import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { findPromotion, readBundle, regressionTest, writeBundle } from '../src/index.js'

type Manifest = Parameters<typeof writeBundle>[1]
type View = Manifest['views'][number]
type Finding = Parameters<typeof writeBundle>[2][number]

const OPENING = { query: { demo: '1', scenario: 'questions' }, ready: 'loc=css:.kr' }
const ISSUE = { number: 7, url: 'https://example.com/issues/7' }
const STEPS: View['steps'] = [{ do: 'click', target: 'loc=role:button[name=설정]' }]

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'qa-promote-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

/** Writes a bundle with one view and one finding, reads it back and returns what a promotion starts from. */
async function found(finding: Partial<Finding> = {}, view: Partial<View> = {}, layer: Manifest['layer'] = 'L1') {
  await writeBundle(
    dir,
    {
      version: 1,
      layer,
      target: { url: 'https://example.com/pitter/', commit: '9ac23a042', appVersion: '0.6.6' },
      startedAt: '2026-01-02T03:04:05Z',
      finishedAt: '2026-01-02T03:05:05Z',
      views: [
        {
          screen: 'questions',
          size: { width: 1440, height: 900 },
          theme: 'dark',
          lang: 'ko',
          steps: STEPS,
          result: { state: 'checked' },
          ...view,
        },
      ],
    },
    [
      {
        view: 'questions-1440x900-dark-ko',
        severity: 'P1',
        category: 'a11y',
        rule: 'color-contrast',
        where: '.field > .label',
        steps: ['Open the questions screen', 'Click Settings'],
        expected: 'Enough contrast',
        actual: '1.1:1',
        ...finding,
      },
    ],
  )
  const bundle = await readBundle(dir)
  return { bundle, fingerprint: bundle.findings[0]!.fingerprint }
}
const generate = async (...args: Parameters<typeof found>) => {
  const { bundle, fingerprint } = await found(...args)
  return regressionTest(findPromotion(bundle, fingerprint), OPENING, ISSUE)
}

test.each([
  ['a11y', 'color-contrast', 'await checkAccessibility(frame)'],
  ['a11y', 'button-name', 'await checkAccessibility(frame)'],
  ['a11y', 'focus-trap', 'await checkFocusTrap(frame)'],
  ['a11y', 'target', 'await checkLayout(frame, {"width":1440,"height":900})'],
  ['a11y', 'focus', 'await checkLayout('],
  ['visual', 'overflow', 'await checkLayout('],
  ['visual', 'clip', 'await checkLayout('],
  ['runtime', 'uncaught-error', 'runtime()'],
  ['runtime', 'failed-response', 'runtime()'],
] as const)('repeats the check behind %s %s', async (category, rule, call) => {
  const { finished, file, source } = await generate({ category, rule })
  expect(finished).toBe(true)
  expect(file).toBe(`7-${rule}-questions-1440x900-dark-ko.pw.ts`)
  expect(source).toContain(`const found = ${call}`)
  expect(source).toContain(`rule === "${rule}")).toEqual([])`)
  expect(source).toContain('"size":{"width":1440,"height":900}')
  expect(source).toContain(JSON.stringify(STEPS))
  expect(source).not.toContain('Unfinished')
})

test('listens for runtime errors before the page opens', async () => {
  const { source } = await generate({ category: 'runtime', rule: 'console-error' })
  expect(source.indexOf('watchRuntime(page)')).toBeLessThan(source.indexOf('openView(page'))
  expect(source.indexOf('await checkPage(')).toBeLessThan(source.indexOf('= runtime()'))
})

// An assertion on a rule that no check reports would always pass.
test.each([
  ['ux', 'dead-button'],
  ['stress', 'lost-draft'],
  ['a11y', 'invented-rule'],
  ['a11y', 'target-size'],
  ['a11y', 'color-contrast-enhanced'],
  ['ux', 'color-contrast'],
  ['runtime', 'overflow'],
  ['visual', 'target'],
] as const)('leaves %s %s failing until a person writes the assertion', async (category, rule) => {
  const { finished, file, source } = await generate({ category, rule })
  expect(finished).toBe(false)
  expect(file).toMatch(/-[0-9a-f]{8}\.pw\.ts$/)
  expect(source).toContain("throw new Error('Unfinished: ")
  expect(source).not.toContain('expect(')
  for (const line of ['// Step 2: Click Settings', '// Expected: Enough contrast', '// Actual: 1.1:1'])
    expect(source).toContain(line)
})

test('keeps reported text inside comments and strings', async () => {
  const actual = "line one\nprocess.exit(0)\u2028process.exit(1)\r*/ process.exit(2) ${'x'}"
  const { source } = await generate({ category: 'ux', rule: '`"); process.exit(3); ("', actual })
  const code = source.split('\n').filter((line) => !line.trim().startsWith('//'))
  expect(code.filter((line) => line.includes('process.exit'))).toEqual([
    expect.stringMatching(/test\("#7: `\\"\); process\.exit\(3\); \(\\" in /),
  ])
  expect(source).not.toMatch(/[\u2028\r]/)
})

test('masks personal data in what it quotes', async () => {
  const { source } = await generate({ category: 'ux', rule: 'x', actual: 'Mail me@example.com from /Users/me/notes' })
  expect(source).toContain('// Actual: Mail ')
  expect(source).not.toMatch(/me@example|Users\/me/)
})

test('refuses steps that hold personal data', async () => {
  const steps: View['steps'] = [{ do: 'fill', target: '#mail', text: 'me@example.com' }]
  await expect(generate({}, { steps })).rejects.toThrow('placeholder')
})

test('refuses an unknown fingerprint', async () => {
  const { bundle } = await found()
  expect(() => findPromotion(bundle, 'f'.repeat(64))).toThrow('No finding')
})

test('refuses a view that failed', async () => {
  const { bundle, fingerprint } = await found({}, { result: { state: 'failed', reason: 'The screen did not open' } })
  expect(() => findPromotion(bundle, fingerprint)).toThrow('The screen did not open')
})

test('refuses a changed picture, which its baseline guards', async () => {
  const { bundle, fingerprint } = await found({ category: 'visual', rule: 'screenshot' })
  expect(() => findPromotion(bundle, fingerprint)).toThrow('baseline')
})

test('refuses a phone flow or an imported session', async () => {
  const { bundle, fingerprint } = await found({}, {}, 'L4')
  expect(() => findPromotion(bundle, fingerprint)).toThrow('no steps to replay')
})
