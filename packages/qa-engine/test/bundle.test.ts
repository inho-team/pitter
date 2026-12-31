import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import * as z from 'zod'
import { isClean, readBundle, writeBundle } from '../src/index.js'

type Manifest = Parameters<typeof writeBundle>[1]
type View = Manifest['views'][number]
type Finding = Parameters<typeof writeBundle>[2][number]

const DARK = 'questions-1440x900-dark-ko'
const LIGHT = 'questions-1440x900-light-ko'

const view = (o: Partial<View> = {}): View => ({
  screen: 'questions',
  size: { width: 1440, height: 900 },
  theme: 'dark',
  lang: 'ko',
  result: { state: 'checked' },
  ...o,
})
const manifest = (o: Partial<Manifest> = {}): Manifest => ({
  version: 1,
  layer: 'L1',
  target: { url: 'https://example.com/pitter/', commit: '9ac23a042', appVersion: '0.6.6' },
  startedAt: '2026-01-02T03:04:05Z',
  finishedAt: '2026-01-02T03:05:05Z',
  views: [view(), view({ theme: 'light' })],
  ...o,
})
const finding = (o: Partial<Finding> = {}): Finding => ({
  view: DARK,
  severity: 'P1',
  category: 'a11y',
  rule: 'contrast',
  where: '#answer',
  steps: ['Open the questions screen'],
  expected: 'at least 4.5:1',
  actual: '1.1:1',
  ...o,
})

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'qa-engine-'))
  await mkdir(join(dir, 'shots', 'nested'), { recursive: true })
  await mkdir(join(dir, 'traces'))
  for (const file of ['shots/a.png', 'shots/nested/a.png', 'a.png', 'traces/a.zip'])
    await writeFile(join(dir, file), 'evidence')
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const fingerprints = async () => (await readBundle(dir)).findings.map((f) => f.fingerprint)

test('reads back what was written', async () => {
  const steps: View['steps'] = [{ do: 'click', target: '#open' }]
  const written = manifest({ views: [view({ steps, shots: ['shots/a.png'], trace: 'traces/a.zip' })] })
  await writeBundle(dir, written, [finding({ shots: ['shots/a.png'] })])

  expect(await readBundle(dir)).toEqual({
    manifest: written,
    findings: [{ ...finding({ shots: ['shots/a.png'] }), fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) }],
  })
})

test('keeps the same problem in dark and light apart', async () => {
  await writeBundle(dir, manifest(), [finding(), finding({ view: LIGHT })])
  expect(new Set(await fingerprints()).size).toBe(2)
})

test('recognises a problem in a later run after its severity, wording and measured value change', async () => {
  await writeBundle(dir, manifest(), [finding()])
  const before = await fingerprints()
  await writeBundle(dir, manifest(), [finding({ severity: 'P2', expected: '4.5:1 or more', actual: '1.3:1' })])
  expect(await fingerprints()).toEqual(before)
})

test('keeps the first of repeated findings', async () => {
  await writeBundle(dir, manifest(), [finding(), finding({ actual: '1.3:1' }), finding({ where: '#other' })])
  expect((await readBundle(dir)).findings).toMatchObject([
    { where: '#answer', actual: '1.1:1' },
    { where: '#other', actual: '1.1:1' },
  ])
})

test('rejects a finding in a view the manifest does not list', async () => {
  const stray = finding({ view: 'questions-390x844-dark-ko' })
  await expect(writeBundle(dir, manifest(), [stray])).rejects.toThrow('unknown view')
})

test('rejects two views with the same id', async () => {
  await expect(writeBundle(dir, manifest({ views: [view(), view()] }), [])).rejects.toThrow(z.ZodError)
})

test('rejects missing evidence when writing and when reading', async () => {
  const noTrace = manifest({ views: [view({ trace: 'traces/missing.zip' })] })
  await expect(writeBundle(dir, noTrace, [])).rejects.toThrow('traces/missing.zip')
  const noShot = finding({ shots: ['shots/missing.png'] })
  await expect(writeBundle(dir, manifest(), [noShot])).rejects.toThrow('shots/missing.png')

  await writeBundle(dir, manifest(), [finding({ shots: ['shots/a.png'] })])
  await rm(join(dir, 'shots/a.png'))
  await expect(readBundle(dir)).rejects.toThrow('shots/a.png')
})

// Most of these files exist, so only the path rule can reject them.
test.each(['a.png', 'shots/../a.png', 'shots/nested/a.png', 'shots\\a.png', '/shots/a.png', 'traces/a.zip'])(
  'rejects %s as a screenshot path',
  async (path) => {
    await expect(writeBundle(dir, manifest(), [finding({ shots: [path] })])).rejects.toThrow(z.ZodError)
    await expect(writeBundle(dir, manifest({ views: [view({ shots: [path] })] }), [])).rejects.toThrow(z.ZodError)
  },
)

test.each([
  { url: 'https://me:placeholder@example.com/' },
  { url: 'file:///pitter/index.html' },
  { url: 'example.com' },
  { commit: '9AC23A042' },
  { commit: '9ac23a' },
])('rejects the target %o', async (wrong) => {
  const target = { ...manifest().target, ...wrong }
  await expect(writeBundle(dir, manifest({ target }), [])).rejects.toThrow(z.ZodError)
})

test('rejects a finding whose fingerprint no longer matches', async () => {
  await writeBundle(dir, manifest(), [finding()])
  const path = join(dir, 'findings.json')
  await writeFile(path, (await readFile(path, 'utf8')).replace('#answer', '#other'))
  await expect(readBundle(dir)).rejects.toThrow(z.ZodError)
})

test('leaves the old bundle readable when a new one is rejected', async () => {
  await writeBundle(dir, manifest(), [finding()])
  const before = await readBundle(dir)
  await expect(writeBundle(dir, manifest({ layer: 'L2' }), [finding({ view: 'unknown' })])).rejects.toThrow()
  expect(await readBundle(dir)).toEqual(before)
})

test('leaves no manifest when the findings could not be written', async () => {
  await writeBundle(dir, manifest(), [])
  await rm(join(dir, 'findings.json'))
  await mkdir(join(dir, 'findings.json'))
  await expect(writeBundle(dir, manifest(), [])).rejects.toThrow()
  expect(existsSync(join(dir, 'manifest.json'))).toBe(false)
})

test('is clean only when every view was checked and nothing was found', async () => {
  await writeBundle(dir, manifest(), [])
  expect(isClean(await readBundle(dir))).toBe(true)

  await writeBundle(dir, manifest(), [finding()])
  expect(isClean(await readBundle(dir))).toBe(false)

  const failed = view({ result: { state: 'failed', reason: 'The screen did not open' } })
  await writeBundle(dir, manifest({ views: [view({ theme: 'light' }), failed] }), [])
  const bundle = await readBundle(dir)
  expect(bundle.findings).toEqual([])
  expect(isClean(bundle)).toBe(false)
})
