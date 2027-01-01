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
import { VideoError } from './video-error.js'

const stack = z.array(z.object({ raw: z.string(), change: StudioProject.shape.pending.element.optional() })).max(200)
type Stack = z.infer<typeof stack>
type Snapshot = Stack[number]
const state = StudioProject.pick({ revision: true, history: true, pending: true }).extend({
  undo: stack,
  redo: stack.default([]),
})
export type Session = { project: StudioProject; undo: Stack; redo: Stack; history: StudioHistory }
const budget = 16 * 1024 * 1024
export function pushSnapshot(stack: Stack, entry: Snapshot) {
  stack.push(entry)
  let bytes = 0
  for (let i = stack.length - 1; i >= 0; i--) {
    bytes += Buffer.byteLength(stack[i]!.raw)
    if (bytes > budget || stack.length - i > 200) {
      stack.splice(0, i + 1)
      break
    }
  }
}

/** Memory-only checkpoints outlive the rolling stacks. A lock token is only returned to its acquirer. */
class StudioHistory {
  private points = new Map<string, string>()
  private lock?: { id: string; until: number }
  constructor(private now: () => number) {}
  locked() {
    if (this.lock && this.lock.until <= this.now()) this.lock = undefined
    return !!this.lock
  }
  check(id?: string) {
    this.locked()
    if (this.lock?.id !== id) throw new VideoError('conflict', 'Check the editing session and try again.')
  }
  acquire(id?: string) {
    this.check(id)
    this.lock = { id: id ?? randomUUID(), until: this.now() + 30000 }
    return this.lock.id
  }
  release(id?: string) {
    this.check(id)
    this.lock = undefined
  }
  checkpoint(name: string, raw: string) {
    let bytes = Buffer.byteLength(raw)
    for (const [key, value] of this.points) if (key !== name) bytes += Buffer.byteLength(value)
    if (bytes > budget || (!this.points.has(name) && this.points.size >= 64))
      throw new VideoError('bad_request', 'Save fewer checkpoints for this project.')
    this.points.set(name, raw)
  }
  get(name: string) {
    return this.points.get(name)
  }
}

export class StudioState {
  constructor(
    private dir: string,
    private now: () => number = Date.now,
  ) {}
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
    const empty: Session = { project, undo: [], redo: [], history: new StudioHistory(this.now) }
    if (!existsSync(file)) return empty
    const saved = state.parse(JSON.parse(readFileSync(file, 'utf8')))
    project.history = saved.history
    if (project.revision !== saved.revision) {
      this.save(empty)
      return empty
    }
    project.pending = saved.pending
    project.canUndo = !!saved.undo.length
    project.canRedo = !!saved.redo.length
    return { ...empty, undo: saved.undo, redo: saved.redo }
  }
  save({ project: { episode, revision, history, pending }, undo, redo }: Session) {
    this.write(this.file(episode), { revision, history, pending, undo, redo })
  }
}
