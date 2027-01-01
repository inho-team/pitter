import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import { StudioProject } from '@pitter/protocol'
import * as z from 'zod'

const state = StudioProject.pick({ revision: true, history: true, pending: true }).extend({
  undo: z.array(z.object({ raw: z.string(), change: StudioProject.shape.pending.element })).max(20),
})
export type Session = { project: StudioProject; undo: z.infer<typeof state>['undo'] }
export class StudioState {
  constructor(private dir: string) {}
  private file(episode: string) {
    return join(this.dir, createHash('sha256').update(episode).digest('hex') + '.json')
  }
  private write(file: string, data: unknown) {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const temp = join(this.dir, randomUUID() + '.tmp')
    try {
      writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
      renameSync(temp, file)
    } finally {
      rmSync(temp, { force: true })
    }
  }
  recent() {
    const file = join(this.dir, 'recent.json')
    if (!existsSync(file)) return []
    return z
      .array(StudioProject.shape.episode)
      .parse(JSON.parse(readFileSync(file, 'utf8')))
      .filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile())
  }
  remember(path: string) {
    this.write(join(this.dir, 'recent.json'), [path, ...this.recent().filter((x) => x !== path)].slice(0, 20))
  }
  restore(project: StudioProject): Session {
    const file = this.file(project.episode)
    if (!existsSync(file)) return { project, undo: [] }
    const saved = state.parse(JSON.parse(readFileSync(file, 'utf8')))
    project.history = saved.history
    if (project.revision !== saved.revision) {
      this.save({ project, undo: [] })
      return { project, undo: [] }
    }
    project.pending = saved.pending
    project.canUndo = !!saved.undo.length
    return { project, undo: saved.undo }
  }
  save({ project: { episode, revision, history, pending }, undo }: Session) {
    this.write(this.file(episode), { revision, history, pending, undo })
  }
}
