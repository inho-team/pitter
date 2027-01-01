import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readFileSync,
  writeFileSync,
} from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import type {
  DoctorState,
  MaintenanceAction,
  Maintenance,
  MemoryNotice,
  ReviewPlace,
  SeenModel,
  Member,
  ServerMessage,
} from '@pitter/protocol'
import { isRetiredAgent } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import type { PromptProfiles } from './prompt-profiles.js'

export function memoryFile<T>(folder: string, read: (fd: number, size: number) => T) {
  if (!lstatSync(folder).isDirectory()) throw new Error('Invalid bot folder.')
  const file = join(folder, 'MEMORY.md')
  if (!lstatSync(file).isFile()) throw new Error('Invalid memory file.')
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Invalid memory file.')
    return read(fd, stat.size)
  } finally {
    closeSync(fd)
  }
}

export class MaintenanceLedger extends EventEmitter {
  private memories = new Map<string, { notice: MemoryNotice; folder: string }>()
  constructor(
    private store: Pick<Store, 'getSetting' | 'setSetting'>,
    private profiles: PromptProfiles,
    private botsDir?: string,
  ) {
    super()
  }
  private models() {
    return this.store.getSetting<SeenModel[]>('models.seen', []).filter((m) => !isRetiredAgent(m.agent ?? ''))
  }
  doctor(): DoctorState {
    return {
      models: this.models().map(({ id, family, firstSeenAt, lastSeenAt }) => ({ id, family, firstSeenAt, lastSeenAt })),
      reviewed: this.store.getSetting('skills.reviewed', {}),
    }
  }
  mark(name: string, model: string) {
    const { models, reviewed } = this.doctor()
    const found = models.find((m) => m.id === model)
    if (!found) return false
    this.store.setSetting('skills.reviewed', { ...reviewed, [name]: { model, family: found.family, at: Date.now() } })
    return true
  }
  snapshot(): Maintenance {
    return {
      models: this.models(),
      memories: Array.from(this.memories.values(), (m) => m.notice),
      folders: this.store.getSetting<string[]>('models.folders', []),
    }
  }
  subscribe(send: (msg: ServerMessage) => void) {
    const update = () => send({ v: 1, type: 'maintenance.changed', state: this.snapshot() })
    this.on('change', update)
    update()
    return () => this.off('change', update)
  }
  see(model?: string | null, agent?: string, place?: ReviewPlace) {
    const id = model?.trim()
    if (!id) return
    const models = this.models()
    const existing = models.find((m) => m.id === id)
    const now = Date.now()
    const changed =
      !existing ||
      (!!place &&
        (!existing.place || existing.place.hostId !== place.hostId || existing.place.worktreeId !== place.worktreeId))
    if (existing) {
      existing.lastSeenAt = now
      if (place) existing.place = place
      if (agent) existing.agent = agent
    } else {
      const family = this.profiles.family({ model: id, engine: agent })
      models.push({
        id,
        agent: agent ?? (family === 'gpt' ? 'codex' : family),
        family,
        firstSeenAt: now,
        lastSeenAt: now,
        status: 'new',
        ...(place ? { place } : {}),
      })
    }
    this.store.setSetting('models.seen', models)
    if (changed) this.emit('change')
  }
  act({ id, action }: Pick<MaintenanceAction, 'id' | 'action'>) {
    if (action === 'backup' || action === 'dismiss') {
      const entry = this.memories.get(id)
      if (!entry) throw new Error('Memory notice expired.')
      if (action === 'backup') {
        const data = memoryFile(entry.folder, (fd) => readFileSync(fd))
        writeFileSync(join(entry.folder, 'MEMORY.md.' + randomUUID() + '.bak'), data, { flag: 'wx', mode: 0o600 })
      }
      this.memories.delete(id)
    } else {
      const models = this.models()
      const target = models.find((m) => m.id === id)
      if (!target) return
      target.status = action
      this.store.setSetting('models.seen', models)
    }
    this.emit('change')
  }
  bot(
    m: Pick<Member, 'id' | 'name'> & { engine?: string | undefined; model?: string | null | undefined },
    place: ReviewPlace,
  ) {
    if (!this.botsDir || !/^[-\w]+$/.test(m.id)) return
    const folder = join(this.botsDir, m.id)
    const folders = this.store.getSetting<string[]>('models.folders', [])
    if (!folders.includes(folder)) this.store.setSetting('models.folders', [...folders, folder])
    this.see(m.model, m.engine, place)
    const key = 'models.bot.' + m.id
    const previous = this.store.getSetting<string | null>(key, null)
    const changed = !!previous && !!m.model && previous !== m.model
    if (m.model) this.store.setSetting(key, m.model)
    try {
      const { lines, size } = memoryFile(folder, (fd, size) => {
        const buf = Buffer.alloc(Math.min(size, 8193))
        const text = buf.toString('utf8', 0, readSync(fd, buf))
        return { lines: text.split('\n').length - Number(text.endsWith('\n')), size }
      })
      if (!changed && size <= 8192 && lines <= 150) return
      this.memories.set(m.id, {
        folder,
        notice: {
          id: m.id,
          name: m.name,
          place,
          changed,
          lines,
          agent: m.engine ?? 'codex',
          ...(m.model ? { model: m.model } : {}),
        },
      })
      this.emit('change')
    } catch {
      /* A missing or unsafe personal file must never prevent a chat. */
    }
  }
}
