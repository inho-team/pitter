import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { fingerprint, QaFinding, QaManifest, QaNewFinding, viewId } from './contract.js'

const MANIFEST = 'manifest.json'
const FINDINGS = 'findings.json'

export type QaBundle = { manifest: QaManifest; findings: QaFinding[] }

/** Zero findings is not enough: a view that failed was never judged. */
export const isClean = ({ manifest, findings }: QaBundle) =>
  findings.length === 0 && manifest.views.every((view) => view.result.state === 'checked')

async function checkReferences(dir: string, manifest: QaManifest, findings: readonly QaNewFinding[]) {
  const views = new Set(manifest.views.map(viewId))
  for (const { view } of findings) if (!views.has(view)) throw new Error(`A finding names an unknown view: ${view}`)

  const files = new Set([...manifest.views, ...findings].flatMap((item) => item.shots))
  for (const { trace } of manifest.views) if (trace) files.add(trace)
  for (const file of files) {
    const found = await stat(join(dir, file)).catch(() => null)
    if (!found?.isFile()) throw new Error(`Evidence file not found: ${file}`)
  }
}

const writeJson = (path: string, value: unknown) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'))

/** Checks everything before the first write. The manifest goes last, so its presence means the bundle is complete. */
export async function writeBundle(
  dir: string,
  manifestInput: z.input<typeof QaManifest>,
  findingInputs: readonly z.input<typeof QaNewFinding>[],
): Promise<void> {
  const manifest = QaManifest.parse(manifestInput)
  const reported = z.array(QaNewFinding).parse(findingInputs)
  await checkReferences(dir, manifest, reported)

  const findings = new Map<string, QaFinding>()
  for (const finding of reported) {
    const id = fingerprint(finding)
    if (!findings.has(id)) findings.set(id, { fingerprint: id, ...finding })
  }

  await mkdir(dir, { recursive: true })
  await rm(join(dir, MANIFEST), { force: true })
  await writeJson(join(dir, FINDINGS), [...findings.values()])
  await writeJson(join(dir, MANIFEST), manifest)
}

export async function readBundle(dir: string): Promise<QaBundle> {
  const manifest = QaManifest.parse(await readJson(join(dir, MANIFEST)))
  const findings = z.array(QaFinding).parse(await readJson(join(dir, FINDINGS)))
  await checkReferences(dir, manifest, findings)
  return { manifest, findings }
}
