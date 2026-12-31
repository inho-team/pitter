import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { findPromotion, isClean, readBundle } from '../src/index.js'
import { importMaestro } from '../src/maestro.js'

// The fixtures follow https://docs.maestro.dev/maestro-flows/workspace-management/test-reports-and-artifacts and the
// report writer of Maestro 2.14. They were written by hand. No device made them.
const FIXTURES = fileURLToPath(new URL('./fixtures/maestro', import.meta.url))
const FROM = {
  target: { url: 'http://127.0.0.1:47991', commit: '9ac23a042', appVersion: '0.6.6' },
  size: { width: 390, height: 844 },
  theme: 'light',
  lang: 'en',
} as const

let dir: string
let out: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'qa-maestro-'))
  out = join(dir, 'bundle')
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const read = async (report = join(FIXTURES, 'report.xml'), artifacts: string | undefined = join(FIXTURES, 'run')) => {
  await importMaestro({ ...FROM, report, artifacts, out })
  return readBundle(out)
}
const reportWith = async (xml: string) => {
  const path = join(dir, 'report.xml')
  await writeFile(path, xml)
  return path
}

test('turns a run into a bundle with one view for each flow', async () => {
  const bundle = await read()
  expect(bundle.manifest).toMatchObject({ layer: 'L4', target: FROM.target })
  expect(bundle.manifest.views.map(({ screen, result }) => [screen, result.state])).toEqual([
    ['tour', 'checked'],
    ['login-flow', 'checked'],
    ['stopped', 'failed'],
    ['broken', 'failed'],
  ])
  expect(isClean(bundle)).toBe(false)
  // 12.5 seconds for one flow, then 48 for the next, which starts 13 seconds after the first.
  const { startedAt, finishedAt } = bundle.manifest
  expect(startedAt).toBe(new Date('2026-01-02T03:04:05').toISOString())
  expect(Date.parse(finishedAt)).toBeGreaterThanOrEqual(Date.parse(startedAt) + 61_000)
})

test('reports a failed flow without personal data', async () => {
  const { findings } = await read()
  expect(findings).toMatchObject([
    { view: 'login-flow-390x844-light-en', rule: 'flow-failed', steps: ['Run the Maestro flow login.yaml'] },
  ])
  expect(findings[0]!.actual).toMatch(/^Assertion is false: "Signed in as .* & 2 others" is visible$/)
  expect(JSON.stringify(findings)).not.toContain('me@example.com')
})

test('takes the pictures that the artifact manifest lists', async () => {
  const { manifest, findings } = await read()
  const [tour, login] = manifest.views
  expect(tour!.shots).toEqual(['shots/tour-1-tour-done.png'])
  expect(login!.shots).toEqual(['shots/login-flow-1-step-003-assertvisible-signed-in.png'])
  expect(findings[0]!.shots).toEqual(login!.shots)
  expect((await readFile(join(out, tour!.shots[0]!))).subarray(1, 4).toString()).toBe('PNG')
})

test('reads the single suite of the documented example', async () => {
  const xml = `<testsuite name="Test Suite" tests="1" failures="0">
    <testcase id="Tour" name="Tour" classname="Tour" status="WARNING"/></testsuite>`
  const { manifest } = await read(await reportWith(xml))
  expect(manifest.views).toMatchObject([{ screen: 'tour', result: { state: 'checked' } }])
})

test('a failed flow cannot become a web test', async () => {
  const bundle = await read()
  expect(() => findPromotion(bundle, bundle.findings[0]!.fingerprint)).toThrow('no steps to replay')
})

test.each([
  ['<html></html>', 'not a JUnit report'],
  ['<testsuites></testsuites>', 'no flows'],
  ['<testsuites><testsuite><testcase name="Tour"/></testsuite></testsuites>', 'no name or status'],
])('refuses %s', async (xml, reason) => {
  await expect(read(await reportWith(xml))).rejects.toThrow(reason)
})

test('refuses XML that ends early', async () => {
  await expect(read(await reportWith('<testsuites><testsuite>'))).rejects.toThrow()
})

test('refuses a folder that is not one run', async () => {
  await expect(read(undefined, FIXTURES)).rejects.toThrow('folder of one run')
})

// Windows makes links to folders without administrator rights, but not links to files.
const target = (outside: string) => (process.platform === 'win32' ? outside : join(outside, 'private.png'))
test.each([
  ['a listed folder', 'linked', 'linked', (outside: string) => outside],
  ['a file in a linked folder', 'linked', 'linked/private.png', (outside: string) => outside],
  ['a picture in a listed folder', 'more/private.png', 'more', target],
])('refuses a link that leads out of the flow folder: %s', async (_name, link, relativePath, to) => {
  const outside = join(dir, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'private.png'), 'private')
  const run = join(dir, 'run')
  await cp(join(FIXTURES, 'run'), run, { recursive: true })
  const flow = join(run, 'tour')
  await mkdir(join(flow, 'more'))
  await symlink(to(outside), join(flow, link), 'junction')
  await writeFile(join(flow, 'manifest.json'), JSON.stringify({ entries: [{ kind: 'SCREENSHOT', relativePath }] }))
  await expect(read(undefined, run)).rejects.toThrow('outside its flow folder')
  expect(existsSync(out)).toBe(false)
})

test('refuses an artifact path that climbs out of the flow folder', async () => {
  const run = join(dir, 'run')
  await cp(join(FIXTURES, 'run'), run, { recursive: true })
  await writeFile(join(run, 'private.png'), 'private')
  const entries = [{ kind: 'SCREENSHOT', relativePath: '../private.png' }]
  await writeFile(join(run, 'tour', 'manifest.json'), JSON.stringify({ entries }))
  await expect(read(undefined, run)).rejects.toThrow('outside its flow folder')
})
