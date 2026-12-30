import { createHash } from 'node:crypto'
import {
  archiveRecord,
  type ArchivedConversation,
  type ArchiveLocal,
  type ArchiveProjects,
  type ArchiveRecord,
  type ArchiveGap,
  type ImportReport,
} from './import-chats-schema.js'

export class ImportError extends Error {
  constructor() {
    super('Could not import the chat archive. Check the file and try again.')
  }
}
export function check(condition: unknown): asserts condition {
  if (!condition) throw new ImportError()
}

async function* lines(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const pending: string[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      // Bound staging before decoding or parsing an untrusted upload.
      check(size <= 256 * 1024 * 1024)
      const chunk = decoder.decode(value, { stream: true })
      let start = 0
      for (let i = chunk.indexOf('\n'); i !== -1; i = chunk.indexOf('\n', start)) {
        pending.push(chunk.slice(start, i))
        yield pending.join('')
        pending.length = 0
        start = i + 1
      }
      if (start < chunk.length) pending.push(chunk.slice(start))
    }
    check(!pending.length && !decoder.decode())
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function indexed<T extends { id: string }>(rows: T[]) {
  const map = new Map(rows.map((r) => [r.id, r]))
  check(map.size === rows.length)
  return map
}
export const key = (hostId: string, sessionId: string) => JSON.stringify([hostId, sessionId])
type Source = { hostId: string; sessionId: string }
const ref = (s: Source) => key(s.hostId, s.sessionId)
type Entry<T extends ArchiveRecord['type']> = Extract<ArchiveRecord, { type: T }>

function conversation(chat: Entry<'chat'>, projects: Map<string, Map<string, ArchiveProjects['worktrees'][number]>>) {
  const tree = projects.get(chat.hostId)?.get(chat.worktreeId)
  check(tree)
  const { type: _, ...meta } = chat
  const data: ArchivedConversation = {
    ...meta,
    path: tree.path,
    branch: tree.branch,
    items: [],
    attachments: [],
    gaps: [],
  }
  const unknown = new Set<string>()
  const items = new Map<string, { kind: string; files?: string[] }>()
  const slots = new Map<string, Set<number>>()
  const pages: Entry<'page'>['items'][] = []
  function page(row: Entry<'page'>) {
    for (const item of row.items) {
      check('id' in item === (chat.kind === 'chat'))
      if ('id' in item) {
        check(!items.has(item.id))
        items.set(item.id, item)
        if (item.kind === 'unknown') unknown.add(item.id)
        slots.set(item.id, new Set())
      }
    }
    pages.push(row.items)
  }
  function add(row: ArchiveGap | Entry<'attachment'>) {
    if ('itemId' in row) {
      const item = items.get(row.itemId)
      check(item)
      if ('name' in row) {
        const seen = slots.get(row.itemId)!
        check(!seen.has(row.index) && row.name === (item.files?.[row.index] ?? 'image'))
        seen.add(row.index)
      } else if (row.reason === 'unknown') check(unknown.delete(row.itemId))
    }
    if (row.type === 'attachment') {
      const bytes = Buffer.from(row.data, 'base64')
      check(bytes.toString('base64') === row.data && createHash('sha256').update(bytes).digest('hex') === row.sha256)
      data.attachments.push(row)
    } else data.gaps.push(row)
  }
  function finish() {
    check(pages.length || data.gaps.some((g) => g.reason === 'history'))
    check(!!chat.providerId !== data.gaps.some((g) => g.reason === 'provider'))
    for (const [id, item] of items) {
      const seen = slots.get(id)!
      check(seen.size >= (item.files?.length ?? 0) && [...seen].every((i) => i < seen.size))
    }
    check(!unknown.size)
    data.items = pages.reverse().flat()
    return data
  }
  return { page, add, finish }
}

function stage(local: ArchiveLocal) {
  const devices = indexed(local.devices)
  const rooms = indexed(local.rooms)
  const messages = indexed(local.messages)
  indexed(local.tasks)
  for (const r of [...local.messages, ...local.sessions]) check(rooms.has(r.roomId))
  const visuals = new Set(
    local.visuals.map((v) => {
      check(messages.has(v.id))
      return key(v.id, v.file)
    }),
  )
  const localVisuals = new Set(visuals)
  const saved = [...local.sessions, ...local.tasks, ...local.bindings]
  const missing = new Set(saved.filter((s) => !devices.has(s.hostId)).map(ref))
  const unregistered = new Set(missing)
  const projects: ArchiveProjects[] = []
  const trees = new Map<string, Map<string, ArchiveProjects['worktrees'][number]>>()
  const chats = new Map<string, ReturnType<typeof conversation>>()
  const gaps: ArchiveGap[] = []
  const unavailable = new Set<string>()
  const offline = new Set<string>()
  const noProjects = new Set<string>()
  let count = messages.size
  let attachments = 0
  function gap(row: ArchiveGap) {
    gaps.push(row)
    if ('id' in row) {
      check(localVisuals.has(key(row.id, row.file)))
      visuals.delete(key(row.id, row.file))
      return
    }
    if (row.reason === 'unregistered') {
      check(unregistered.has(ref(row)))
      missing.delete(ref(row))
      return
    }
    if (row.reason === 'offline') {
      check(devices.get(row.hostId)?.connected === false)
      offline.add(row.hostId)
      return
    }
    check(devices.get(row.hostId)?.connected)
    if (row.reason === 'projects') noProjects.add(row.hostId)
    if (!('sessionId' in row)) return
    const chat = chats.get(ref(row))
    if (!chat && (row.reason === 'location' || row.reason === 'history')) {
      unavailable.add(ref(row))
      return
    }
    check(chat && row.reason !== 'location')
    chat.add(row)
  }
  function add(row: Exclude<ArchiveRecord, Entry<'end' | 'pitter'>>) {
    if (row.type === 'gap') return gap(row)
    check(devices.get(row.hostId)?.connected)
    if (row.type === 'projects') {
      check(!trees.has(row.hostId))
      const repos = indexed(row.repos)
      for (const tree of row.worktrees) check(repos.has(tree.repoId))
      trees.set(row.hostId, indexed(row.worktrees))
      projects.push(row)
      return
    }
    const id = ref(row)
    if (row.type === 'chat') {
      check(!chats.has(id) && !unavailable.has(id))
      chats.set(id, conversation(row, trees))
      return
    }
    const chat = chats.get(id)
    check(chat)
    if (row.type === 'page') {
      count += row.items.length
      chat.page(row)
    } else {
      attachments++
      chat.add(row)
    }
  }
  function finish(report: ImportReport) {
    check(report.messages === count && report.attachments === attachments && report.chats === chats.size)
    check(report.gaps === gaps.length && report.complete === (gaps.length === 0))
    check(!missing.size && !visuals.size)
    for (const { id, connected } of devices.values())
      check(connected ? trees.has(id) || noProjects.has(id) : offline.has(id))
    for (const s of saved) if (devices.get(s.hostId)?.connected) check(chats.has(ref(s)) || unavailable.has(ref(s)))
    return { archive: { local, projects, gaps, report }, chats: [...chats.values()].map((c) => c.finish()) }
  }
  return { add, finish }
}

export async function validate(stream: ReadableStream<Uint8Array>) {
  const digest = createHash('sha256')
  let staging: ReturnType<typeof stage> | undefined
  let report: ImportReport | undefined
  try {
    for await (const line of lines(stream)) {
      check(!report)
      const parsed = JSON.parse(line)
      check(JSON.stringify(parsed) === line)
      const row = archiveRecord.parse(parsed)
      if (row.type === 'end') {
        const { type: _, ...footer } = row
        check(footer.sha256 === digest.digest('hex'))
        report = footer
      } else {
        digest.update(line + '\n')
        if (row.type === 'pitter') {
          check(!staging)
          staging = stage(row)
        } else {
          check(staging)
          staging.add(row)
        }
      }
    }
    check(report && staging)
    return staging.finish(report)
  } catch {
    throw new ImportError()
  }
}
