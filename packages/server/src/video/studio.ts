import { validateEpisode } from './project-path.js'
import { createHash, randomUUID } from 'node:crypto'
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from '../diagnostics/sync-fs.js'
import { tmpdir } from 'node:os'
import { dirname, join, isAbsolute, basename } from 'node:path'
import { StudioProject, StudioTimeline, type StudioEdit, type StudioRequest, type StudioResult } from '@pitter/protocol'
import * as z from 'zod'
import { timelineLayers, normalizeLayers, validateTimeline } from './studio-time.js'
import { StudioState, pushSnapshot, type Session } from './studio-state.js'
import { VideoError } from './video-error.js'
import { failure, parseJson } from './video-response.js'

type Run = (args: string[]) => Promise<{ out: string; err: string; code: number | null }>
type Proposal = StudioProject['pending'][number]

const source = z.looseObject({
  audio: z.looseObject({ narration_gain_db: z.record(z.string(), z.number()).optional() }).optional(),
  lines: z.array(z.looseObject({ id: z.string(), narration: z.string().optional() })),
  scenes: z.array(z.looseObject({ kind: z.string() })),
})
const digest = (raw: string) => createHash('sha256').update(raw).digest('hex')
function invalid(message: string): never {
  throw new VideoError('bad_request', message)
}
function stale(): never {
  throw new VideoError('conflict', 'The project has changed. Reopen it to review the latest version.')
}
function canonical(episode: string) {
  if (!isAbsolute(episode) || basename(episode) !== 'episode.json') invalid('Choose the absolute path to episode.json.')
  if (!statSync(episode, { throwIfNoEntry: false })?.isFile()) invalid('The episode file does not exist.')
  const path = realpathSync.native(episode, { encoding: 'utf8' })
  if (basename(path) !== 'episode.json') invalid('Choose episode.json.')
  return path
}
function read(path: string) {
  const stat = statSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.size > 8 * 1024 * 1024) invalid('Choose an episode.json file up to 8 MB.')
  return readFileSync(path, 'utf8')
}
function decode(raw: string) {
  try {
    return source.parse(JSON.parse(raw))
  } catch {
    return invalid('Invalid episode.json.')
  }
}
const slot = (e: StudioEdit) => [e.target, e.index, e.field].join('/')
function reorder(doc: z.infer<typeof source>, from: number, value: string) {
  const to = Number(value)
  const count = doc.scenes.length - (doc.scenes.at(-1)?.kind === 'title' && !doc.scenes.at(-1)?.lines ? 1 : 0)
  if (!/^(0|[1-9][0-9]*)$/.test(value) || from === to || from >= count || to >= count)
    invalid('Choose a different narrated scene.')
  let offset = 0
  const blocks = doc.scenes.slice(0, count).map((scene) => {
    const ids = scene.lines
    if (!Array.isArray(ids) || !ids.length) invalid('Each moved scene needs narration.')
    const lines = doc.lines.slice(offset, offset + ids.length)
    if (ids.some((id, i) => typeof id !== 'string' || lines[i]?.id !== id))
      invalid('Narration must follow scene order.')
    offset += ids.length
    return lines
  })
  if (offset !== doc.lines.length || new Set(doc.lines.map((l) => l.id)).size !== offset)
    invalid('Each line must belong to exactly one scene.')
  blocks.splice(to, 0, blocks.splice(from, 1)[0]!)
  doc.lines = blocks.flat()
  doc.scenes.splice(to, 0, doc.scenes.splice(from, 1)[0]!)
  return JSON.stringify(doc, null, 2) + '\n'
}
function checkLevel(p: StudioProject, q: StudioRequest) {
  if ('edit' in q && q.edit?.field === 'gain_db' && p.lines[q.edit.index]?.gainDb === undefined)
    invalid('This line has no gain control.')
}
function trimLine(doc: z.infer<typeof source>, index: number, value: string) {
  const id = doc.lines[index]?.id
  const db = Number(value)
  if (!id || !/^[-+]?\d+(?:\.\d+)?$/.test(value) || db < -60 || db > 12)
    invalid('Select a narration line and a level from -60 to +12 dB.')
  const audio = (doc.audio ??= {})
  if ((audio.narration_gain_db?.[id] ?? 0) === db) invalid('The level has not changed.')
  audio.narration_gain_db = { ...audio.narration_gain_db, [id]: db }
  return JSON.stringify(doc, null, 2) + '\n'
}
function apply(raw: string, edit: StudioEdit) {
  const doc = decode(raw)
  if (edit.field === 'gain_db') return trimLine(doc, edit.index, edit.value)
  if (edit.field === 'order') return reorder(doc, edit.index, edit.value)
  const item = edit.target === 'scene' ? doc.scenes[edit.index] : doc.lines[edit.index]
  if (!item || !Object.hasOwn(item, edit.field)) invalid('Select an existing field.')
  let next: unknown = edit.value
  if (edit.field === 'camera_path') {
    try {
      next = JSON.parse(edit.value)
    } catch {
      invalid('Invalid camera path JSON.')
    }
    if (!next || typeof next !== 'object' || !('keys' in next) || !Array.isArray(next.keys) || !next.keys.length)
      invalid('Expected camera keys.')
  } else if (typeof item[edit.field] !== 'string') invalid('Select a text field.')
  if (edit.field === 'background' && !/^#[a-f0-9]{6}$/i.test(edit.value)) invalid('Use a six-digit hex color.')
  if (JSON.stringify(item[edit.field]) === JSON.stringify(next)) invalid('The field has not changed.')
  item[edit.field] = next
  return JSON.stringify(doc, null, 2) + '\n'
}

export class Studio {
  private sessions = new Map<string, Session>()
  private opening = new Map<string, Promise<StudioResult>>()
  private busy = new Set<string>()
  private seq = Date.now()
  private state: StudioState
  constructor(
    private run: Run,
    private themes: string,
    dir: string,
    private now: () => number = Date.now,
  ) {
    this.state = new StudioState(dir, this.now)
  }
  private cursor(p: StudioProject, actor: string, at: number, edit?: StudioEdit, proposalId?: string) {
    if (at > p.totalSecs) invalid('Cursor is outside the timeline.')
    const info = edit ? { edit, ...(proposalId ? { proposalId } : { draftId: randomUUID() }) } : {}
    p.cursors = [
      { actor, at, updatedAt: this.now(), ...info },
      ...(p.cursors ?? []).filter((c) => c.actor !== actor),
    ].slice(0, 32)
    p.seq = ++this.seq
  }
  private async load(path: string, raw: string, previousFps?: number) {
    validateEpisode(path, raw)
    const doc = decode(raw)
    const r = await this.run(['timeline', '--episode', path, '--json'])
    const report = parseJson(r.out)
    const timeline = StudioTimeline.safeParse(report)
    if (r.code !== 0 || !timeline.success) invalid(failure(report, r.err))
    const t = timeline.data
    if (t.scenes.length !== doc.scenes.length || t.lines.length !== doc.lines.length) invalid('Incomplete timeline.')
    if (t.fps < 1 || t.fps > 1000) invalid('Choose a supported frame rate.')
    const refs = doc.scenes.map((scene) => {
      if (scene.lines === undefined) return []
      if (!Array.isArray(scene.lines) || !scene.lines.every((id) => typeof id === 'string'))
        invalid('Check the narration for each scene.')
      return scene.lines as string[]
    })
    const layers = timelineLayers(t, refs)
    const grid = previousFps === undefined ? normalizeLayers(layers, t.fps) : layers
    const issues = validateTimeline(grid, t.fps, previousFps)
    if (issues.length) invalid('Check scene timing and narration references before saving.')
    for (const [i, span] of [...t.lines, ...t.scenes].entries()) {
      span.start = grid[i]!.startUs / 1_000_000
      span.end = grid[i]!.endUs / 1_000_000
    }
    const lines = t.lines.map((l, i) => {
      const line = doc.lines[i]!
      if (line.id !== l.id) invalid('Unexpected narration order.')
      return { ...l, narration: line.narration ?? '' }
    })
    const scenes = t.scenes.map((s, i) => {
      const v = doc.scenes[i]!
      const pick = (name: string) => (typeof v[name] === 'string' ? v[name] : undefined)
      const assets = Array.isArray(v.parts)
        ? [...new Set(v.parts.flatMap((p) => (typeof p?.file === 'string' ? [String(p.file)] : [])))]
        : []
      return {
        ...s,
        heading: pick('heading'),
        text: pick('text'),
        background: pick('background'),
        camera_path: v.camera_path ? JSON.stringify(v.camera_path, null, 2) : undefined,
        assets,
      }
    })
    return StudioProject.parse({
      ...t,
      lines,
      scenes,
      episode: path,
      revision: digest(raw),
      seq: ++this.seq,
      canUndo: false,
      pending: [],
      history: [],
    })
  }
  async request(q: StudioRequest): Promise<StudioResult> {
    if (q.action === 'recent') return { recent: this.state.recent() }
    const path = canonical(q.episode)
    if (q.action !== 'open') return this.execute(q, path)
    const existing = this.opening.get(path)
    if (existing) return existing
    const pending = this.execute(q, path)
    this.opening.set(path, pending)
    try {
      return await pending
    } finally {
      this.opening.delete(path)
    }
  }
  private async execute(q: Exclude<StudioRequest, { action: 'recent' }>, path: string): Promise<StudioResult> {
    if (this.busy.has(path) && q.action === 'poll') return {}
    if (this.busy.has(path)) throw new VideoError('conflict', 'A change is being saved. Retry shortly.')
    const raw = read(path)
    const revision = digest(raw)
    if ('revision' in q && q.revision !== revision) stale()
    const cached = this.sessions.get(path)
    const session =
      cached?.project.revision === revision && q.action !== 'open' ? cached : await this.refresh(path, raw, revision)
    const p = session.project
    if (q.action === 'open') this.state.remember(path)
    this.expire(p)
    checkLevel(p, q)
    if (q.action === 'cursor') {
      if (q.edit) apply(raw, q.edit)
      this.cursor(p, q.actor, q.at, q.edit)
      return { project: p }
    }
    if (q.action === 'move')
      return this.change(
        {
          action: 'edit',
          episode: path,
          revision,
          edit: { target: 'scene', field: 'order', index: q.from, value: String(q.to) },
        },
        session,
        raw,
      )
    if (q.action === 'open' || q.action === 'poll')
      return q.action === 'poll' && q.since === p.seq ? {} : { project: p }
    if (q.action === 'preview') return this.preview(q, p, raw)
    if (q.action === 'history' || q.action === 'undo') return this.historyAction(q, session, raw)
    return this.change(q, session, raw)
  }
  private expire(p: StudioProject) {
    const alive = p.cursors?.filter((c) => this.now() - c.updatedAt < 30000)
    if (alive && alive.length !== p.cursors?.length) {
      p.cursors = alive
      p.seq = ++this.seq
    }
  }
  private previewEdit(q: Extract<StudioRequest, { action: 'preview' }>, p: StudioProject) {
    if (q.draftId) {
      if (q.proposal) invalid('Choose a draft or a proposal.')
      const cursor = p.cursors?.find((c) => c.draftId === q.draftId)
      if (!cursor?.edit) invalid('The draft has changed or expired.')
      return { edit: cursor.edit }
    }
    const proposal = p.pending.find((x) => x.id === q.proposal)
    if (q.proposal && !proposal) invalid('The proposal has already been reviewed.')
    return proposal
  }
  private async preview(q: Extract<StudioRequest, { action: 'preview' }>, p: StudioProject, raw: string) {
    const { episode: path, revision } = p
    const proposal = this.previewEdit(q, p)

    const dir = mkdtempSync(join(tmpdir(), 'pitter-frame-'))
    const input = proposal ? join(dirname(path), '.studio-' + randomUUID() + '.json') : path
    try {
      if (proposal) writeFileSync(input, apply(raw, proposal.edit), { flag: 'wx', mode: 0o600 })
      validateEpisode(input)
      const out = join(dir, 'preview.png')
      const r = await this.run([
        'frame',
        input,
        '--at',
        String(q.at),
        '--out',
        out,
        '--themes',
        this.themes,
        '--json',
        ...(p.draft ? ['--draft'] : []),
      ])
      if (r.code !== 0) invalid(failure(parseJson(r.out), r.err))
      if (digest(read(path)) !== revision) stale()
      return { image: 'data:image/png;base64,' + readFileSync(out).toString('base64') }
    } finally {
      if (proposal) rmSync(input, { force: true })
      rmSync(dir, { recursive: true, force: true })
    }
  }
  private async refresh(path: string, raw: string, revision: string) {
    let session = this.sessions.get(path)
    this.busy.add(path)
    try {
      const fresh = await this.load(path, raw)
      if (digest(read(path)) !== revision) stale()
      if (session?.project.revision === revision) {
        Object.assign(session.project, {
          ...fresh,
          pending: session.project.pending,
          history: session.project.history,
          canUndo: session.undo.length > 0,
          canRedo: !!session.redo.length,
        })
      } else {
        if (this.sessions.size >= 32 && !this.sessions.has(path)) {
          const free = [...this.sessions].find(([k, s]) => !this.busy.has(k) && !s.history.locked())
          if (!free) invalid('Too many active Studio projects.')
          this.sessions.delete(free[0])
        }
        session = this.state.restore(fresh)
        this.sessions.set(path, session)
      }
    } finally {
      this.busy.delete(path)
    }
    return session
  }
  private async historyAction(
    q: Extract<StudioRequest, { action: 'history' | 'undo' }>,
    s: Session,
    raw: string,
  ): Promise<StudioResult> {
    const { project, history } = s
    const op = q.action === 'undo' ? 'undo' : q.operation
    if (op === 'lock') return { lockId: history.acquire(q.lockId) }
    history.check(q.lockId)
    if (op === 'release') {
      history.release(q.lockId)
      return {}
    }
    const name = q.action === 'history' ? q.name : undefined
    if ((op === 'checkpoint' || op === 'restore') && !name) invalid('Name the checkpoint first.')
    if (op === 'checkpoint') {
      history.checkpoint(name!, raw)
      return {}
    }
    if (project.pending.length) invalid('Review pending changes before undoing.')
    const entry =
      op === 'restore' ? { raw: history.get(name!), change: undefined } : (op === 'undo' ? s.undo : s.redo).at(-1)
    if (!entry?.raw) invalid('This version is no longer available.')
    await this.save(s, entry.raw, raw, op, entry.change, q.lockId)
    if (entry.change) {
      const status = op === 'undo' ? ('undone' as const) : ('edited' as const)
      project.history = [{ ...entry.change, status, time: this.now() }, ...project.history].slice(0, 100)
    }
    project.cursors = []
    project.seq = ++this.seq
    this.state.save(s)
    return { project }
  }
  private async change(
    q: Extract<StudioRequest, { action: 'propose' | 'review' | 'edit' }>,
    session: Session,
    raw: string,
  ) {
    const p = session.project
    if (
      'edit' in q &&
      p.pending.some((x) => q.edit.field === 'order' || x.edit.field === 'order' || slot(x.edit) === slot(q.edit))
    )
      invalid('Review the pending change to this field first.')
    if (q.action === 'propose') {
      if (p.pending.length >= 64) invalid('Review pending changes first.')
      apply(raw, q.edit)
      const id = randomUUID()
      p.pending.push({ id, actor: q.actor, edit: q.edit })
      const target = q.edit.target === 'scene' ? p.scenes[q.edit.index] : p.lines[q.edit.index]
      const prior = p.cursors?.find((c) => c.actor === q.actor)
      const at = prior && prior.at >= target!.start && prior.at < target!.end ? prior.at : target!.start
      this.cursor(p, q.actor, at, q.edit, id)
      this.state.save(session)
      return { project: p }
    }
    const change =
      q.action === 'review' ? p.pending.find((x) => x.id === q.id) : { id: randomUUID(), actor: '', edit: q.edit }
    if (!change) invalid('This change is no longer available.')
    const status: StudioProject['history'][number]['status'] =
      q.action === 'edit' ? 'edited' : q.accept ? 'accepted' : 'rejected'
    if (status !== 'rejected') await this.save(session, apply(raw, change.edit), raw, 'edit', change)
    p.pending = p.pending.filter((x) => x.id !== change.id)
    p.history = [{ ...change, status, time: this.now() }, ...p.history].slice(0, 100)
    this.finishCursors(p, change, status === 'rejected')
    this.state.save(session)
    p.seq = ++this.seq
    return { project: p }
  }
  private finishCursors(p: StudioProject, change: Proposal, rejected: boolean) {
    if (!rejected && change.edit.field === 'order') {
      p.cursors = []
      return
    }
    p.cursors = p.cursors?.filter((c) => c.proposalId !== change.id && (rejected || !c.draftId))
  }
  private async save(
    session: Session,
    next: string,
    raw: string,
    op: 'edit' | 'undo' | 'redo' | 'restore',
    change?: Proposal,
    lockId?: string,
  ) {
    const p = session.project
    const { episode: path, revision } = p
    if (Buffer.byteLength(next) > 8 * 1024 * 1024) invalid('The episode exceeds 8 MB.')
    const temp = join(dirname(path), '.studio-' + randomUUID() + '.json')
    this.busy.add(path)
    try {
      writeFileSync(temp, next, { flag: 'wx', mode: statSync(path).mode & 0o777 })
      const updated = await this.load(temp, next, p.fps)
      const check = await this.run(['check', temp, '--json', '--themes', this.themes])
      const report = parseJson(check.out)
      if (check.code !== 0 || report?.ok !== true) invalid(failure(report, check.err))
      if (digest(read(path)) !== revision) stale()
      if (op !== 'edit') session.history.check(lockId)
      renameSync(temp, path)
      if (op === 'undo') session.undo.pop()
      else if (op === 'redo') session.redo.pop()
      else session.redo = []
      pushSnapshot(op === 'undo' ? session.redo : session.undo, { raw, change })
      Object.assign(p, {
        ...updated,
        episode: path,
        canUndo: !!session.undo.length,
        canRedo: !!session.redo.length,
        pending: p.pending,
        history: p.history,
      })
    } finally {
      this.busy.delete(path)
      rmSync(temp, { force: true })
    }
  }
}
