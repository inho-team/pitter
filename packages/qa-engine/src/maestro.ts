import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { DOMParser, onErrorStopParsing } from '@xmldom/xmldom'
import * as z from 'zod'
import { writeBundle } from './bundle.js'
import { viewId, type QaNewFinding, type QaView } from './contract.js'
import type { ImportedFrom } from './imported.js'
import { mask, slug } from './private.js'
import { normalise } from './runtime.js'

// Formats: https://docs.maestro.dev/maestro-flows/workspace-management/test-reports-and-artifacts

type Flow = { name: string; file: string; status: string; failure: string; start: number; end: number }

/** Reads what `maestro test --format junit` wrote. Its times are local and have no zone. */
function readReport(xml: string, writtenAt: number): Flow[] {
  const document = new DOMParser({ onError: onErrorStopParsing }).parseFromString(xml, 'text/xml')
  if (!['testsuites', 'testsuite'].includes(document.documentElement?.tagName ?? ''))
    throw new Error('This is not a JUnit report. Make one with maestro test --format junit')
  const flows = [...document.getElementsByTagName('testcase')].map((test): Flow => {
    const name = test.getAttribute('name')
    const status = test.getAttribute('status')
    if (!name || !status) throw new Error('A test case has no name or status, so Maestro did not write this report')
    const started = Date.parse(test.getAttribute('timestamp') ?? '')
    const start = Number.isNaN(started) ? writtenAt : started
    return {
      name,
      status,
      file: test.getAttribute('file') ?? '',
      failure: test.getElementsByTagName('failure')[0]?.textContent?.trim() ?? '',
      start,
      end: start + (Number(test.getAttribute('time')) || 0) * 1000,
    }
  })
  if (!flows.length) throw new Error('The report holds no flows')
  return flows
}

const Artifacts = z.object({
  entries: z.array(z.object({ kind: z.string(), relativePath: z.string(), count: z.number().optional() })),
})

/** Where a file really is. A link could otherwise put any file of this computer into a bundle that people share. */
async function realInside(folder: string, path: string): Promise<string> {
  const real = await realpath(join(folder, path))
  const inside = relative(folder, real)
  if (inside.split(sep)[0] === '..' || isAbsolute(inside)) throw new Error('An artifact lies outside its flow folder')
  return real
}

/** The pictures of each flow folder in one `--test-output-dir` run, by the slug of the folder name. */
async function readPictures(run: string): Promise<Map<string, string[]>> {
  const pictures = new Map<string, string[]>()
  for (const entry of await readdir(run, { withFileTypes: true })) {
    if (!entry.isDirectory() || !existsSync(join(run, entry.name, 'manifest.json'))) continue
    const folder = await realpath(join(run, entry.name))
    const { entries } = Artifacts.parse(JSON.parse(await readFile(await realInside(folder, 'manifest.json'), 'utf8')))
    const files: string[] = []
    for (const { kind, relativePath, count } of entries) {
      if (kind !== 'SCREENSHOT' && kind !== 'TAKE_SCREENSHOT') continue
      const path = await realInside(folder, relativePath)
      // One entry can stand for a whole folder of pictures.
      if (count === undefined && !(await stat(path)).isDirectory()) files.push(path)
      else
        for (const name of (await readdir(path)).sort())
          files.push(await realInside(folder, join(relative(folder, path), name)))
    }
    pictures.set(
      slug(entry.name, 'flow'),
      files.filter((file) => file.toLowerCase().endsWith('.png')),
    )
  }
  if (!pictures.size) throw new Error('No flow folder with a manifest.json here. Name the folder of one run')
  return pictures
}

/** WARNING means that only optional steps failed. Anything else that is not a success was never judged. */
const PASSED = ['SUCCESS', 'WARNING']

type MaestroRun = ImportedFrom & { report: string; artifacts?: string | undefined; out: string }

/** Turns one Maestro run on one device into an evidence bundle. Each flow is one view. */
export async function importMaestro({ report, artifacts, out, target, size, theme, lang }: MaestroRun) {
  const flows = readReport(await readFile(report, 'utf8'), (await stat(report)).mtimeMs)
  const pictures = artifacts ? await readPictures(artifacts) : undefined
  await mkdir(join(out, 'shots'), { recursive: true })

  const views: QaView[] = []
  const findings: QaNewFinding[] = []
  for (const { name, file, status, failure } of flows) {
    const screen = slug(name, 'flow')
    const shots: string[] = []
    for (const [at, from] of (pictures?.get(screen) ?? []).entries()) {
      const shot = `shots/${screen}-${at + 1}-${slug(basename(from, '.png'), 'picture')}.png`
      await copyFile(from, join(out, shot))
      shots.push(shot)
    }
    const failed = status === 'ERROR' && failure !== ''
    const judged = failed || PASSED.includes(status)
    const view: QaView = {
      screen,
      size,
      theme,
      lang,
      steps: [],
      result: judged ? { state: 'checked' } : { state: 'failed', reason: `Maestro ended the flow as ${status}` },
      shots,
    }
    views.push(view)
    if (!failed) continue
    const actual = mask(failure).slice(0, 1000)
    findings.push({
      view: viewId(view),
      severity: 'P1',
      category: 'ux',
      rule: 'flow-failed',
      where: normalise(actual),
      steps: [`Run the Maestro flow ${mask(file ? basename(file) : name)}`],
      expected: 'Every step of the flow succeeds',
      actual,
      shots,
    })
  }
  const iso = (ms: number) => new Date(ms).toISOString()
  const startedAt = iso(Math.min(...flows.map((flow) => flow.start)))
  const finishedAt = iso(Math.max(...flows.map((flow) => flow.end)))
  await writeBundle(out, { version: 1, layer: 'L4', target, startedAt, finishedAt, views }, findings)
  return { views, findings }
}
