import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, rmSync, lstatSync } from '../diagnostics/sync-fs.js'
import { basename, dirname, join } from 'node:path'
import { VideoProduction } from '@pitter/protocol'
import * as z from 'zod'
export type Pipeline = Array<{ id: string; ko: string; checklist: string[] }>

export const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const source = z.object({
  lines: z.array(z.object({ id: z.string(), narration: z.string() })).min(1),
  scenes: z.array(z.object({ lines: z.array(z.string()).default([]) })),
})

export function production(episode: string, pipeline: Pipeline): VideoProduction {
  const raw = readFileSync(episode, 'utf8')
  const data = source.parse(JSON.parse(raw))
  const revision = digest(raw)
  const file = join(dirname(episode), 'production.json')
  const existing = lstatSync(file, { throwIfNoEntry: false })
  if (existing && !existing.isFile()) throw new Error('Expected a regular production.json file.')
  const previous = existing ? VideoProduction.strict().parse(JSON.parse(readFileSync(file, 'utf8'))) : undefined
  if (previous && previous.episode !== basename(episode)) throw new Error('production.json belongs to another episode.')
  const saved = new Map(previous?.stages.flatMap((s) => s.checks.map((c) => [c.id, c] as const)))
  const report: VideoProduction = {
    version: 1,
    episode: basename(episode),
    revision,
    viewer: previous?.viewer ?? '',
    shots: data.scenes.map((scene, i) => ({ scene: i, lines: scene.lines })),
    stages: pipeline.map((stage) => ({
      id: stage.id,
      title: stage.ko,
      checks: stage.checklist.map((text) => {
        const id = stage.id + '-' + digest(text).slice(0, 16)
        const check = saved.get(id)
        return check && previous?.revision === revision && check.evidence.trim()
          ? { ...check, text }
          : { id, text, status: 'unknown', evidence: check?.evidence ?? '' }
      }),
    })),
  }
  const tmp = file + '.' + randomUUID()
  try {
    writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
    if (previous && previous.revision !== revision)
      writeFileSync(file + '.' + randomUUID() + '.bak', readFileSync(file), { flag: 'wx' })
    renameSync(tmp, file)
  } finally {
    rmSync(tmp, { force: true })
  }
  return report
}
