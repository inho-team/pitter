import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readBundle, writeBundle, type QaNewFinding, type QaView } from '@pitter/qa-engine'
import { check, resolveConfig } from 'prettier'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openingOf, promote } from '../e2e/qa/promote.js'
import { views } from '../e2e/qa/screens.js'

const PHONE = { width: 390, height: 844 }
const view = (more: Partial<QaView> = {}): QaView => ({
  screen: 'approval',
  size: { width: 1440, height: 900 },
  theme: 'light',
  lang: 'ko',
  steps: [{ do: 'click', target: 'loc=role:button[name=설정]' }],
  result: { state: 'checked' },
  shots: [],
  ...more,
})
const contrast: QaNewFinding = {
  view: 'approval-1440x900-light-ko',
  severity: 'P1',
  category: 'a11y',
  rule: 'color-contrast',
  where: '.label',
  steps: ['Open the approval screen'],
  expected: 'Enough contrast',
  actual: '1.1:1',
  shots: [],
}

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'qa-promote-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

async function bundleWith(finding: QaNewFinding) {
  const bundle = join(dir, 'bundle')
  await writeBundle(
    bundle,
    {
      version: 1,
      layer: 'L1',
      target: { url: 'https://example.com/pitter/', commit: '9ac23a042', appVersion: '0.6.6' },
      startedAt: '2026-01-02T03:04:05Z',
      finishedAt: '2026-01-02T03:05:05Z',
      views: [view()],
    },
    [finding],
  )
  const fingerprint = (await readBundle(bundle)).findings[0]!.fingerprint
  return { bundle, finding: fingerprint, issue: 7, out: join(dir, 'regressions') }
}

test('opens a screen of the gate the way the gate does', () => {
  const known = views.find(
    (one) => one.screen === 'approval' && one.size.width === PHONE.width && one.theme === 'dark',
  )!
  const opening = openingOf(view({ size: PHONE, theme: 'dark' }))
  expect(opening).toEqual({ query: known.query, ready: known.ready })
})

test('opens any other view through the scenario it names', () => {
  const explored = view({ screen: 'chat-settings', lang: 'en', size: PHONE })
  expect(() => openingOf(explored)).toThrow('--scenario')
  expect(openingOf(explored, 'questions').query).toMatchObject({
    scenario: 'questions',
    viewport: 'mobile',
    theme: 'light',
    lang: 'en',
  })
})

test('refuses a size and a scenario the demo does not have', () => {
  expect(() => openingOf(view({ size: { width: 800, height: 600 } }))).toThrow('800x600')
  expect(() => openingOf(view(), 'nothing')).toThrow('not a demo scenario')
})

test.each([
  { finding: contrast, finished: true },
  { finding: { ...contrast, category: 'ux' as const, rule: 'dead-button' }, finished: false },
])('writes a formatted test (finished: $finished) and never overwrites it', async ({ finding, finished }) => {
  const request = await bundleWith(finding)
  const written = await promote(request)
  expect(written.finished).toBe(finished)
  // The format check of the repository would fail on it otherwise.
  const source = await readFile(written.path, 'utf8')
  const options = await resolveConfig(import.meta.filename)
  expect(await check(source, { ...options, filepath: written.path })).toBe(true)

  await expect(promote(request)).rejects.toThrow('already exists')
  expect(await readFile(written.path, 'utf8')).toBe(source)
})

test('leaves no file behind when it refuses', async () => {
  const request = await bundleWith(contrast)
  await expect(promote({ ...request, finding: 'f'.repeat(64) })).rejects.toThrow('No finding')
  await expect(readdir(request.out)).rejects.toThrow('ENOENT')
})
