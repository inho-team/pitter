import {
  cleanChatTitle,
  plainPreview,
  workToolTarget,
  isVideoJobOver,
  memberOf,
  type ChannelSnapshot,
  type VideoJob,
  type WorkCard,
  type WorkState,
} from '@pitter/protocol'
import { elapsed } from './talk'
import type { Lists } from './lists'
import type { Live } from './live'
import type { SessionRef } from './views'

export function watchFloor(live: Live, receive: (cards: WorkCard[]) => void) {
  const leave = live.join({
    closed() {},
    receive(m) {
      if (m.type === 'work.changed' && Array.isArray(m.cards)) receive(m.cards)
    },
  })
  live.post({ v: 1, type: 'work.watch', on: true })
  return () => {
    leave()
    live.post({ v: 1, type: 'work.watch', on: false })
  }
}

const same = (a: SessionRef | undefined, b: SessionRef) => a?.hostId === b.hostId && a.sessionId === b.sessionId
export type FloorRow = {
  key: string
  state: WorkState
  /** The last confirmed state while the current one is unknown. */
  last?: WorkState
  title: string
  detail: string
  duration?: string
  failed: boolean
  chat?: SessionRef
  terminal?: string
  space?: string
  video?: VideoJob
}

function details(c: WorkCard, root: string | undefined, last: string) {
  if (c.files.length) {
    const base = root?.replaceAll('\\', '/').replace(/\/$/, '')
    return c.files
      .slice(0, 4)
      .map((f) => {
        const path = f.path.replaceAll('\\', '/')
        const name =
          base && path.startsWith(base + '/')
            ? path.slice(base.length + 1)
            : /^(\/|[A-Za-z]:\/)/.test(path)
              ? path.split('/').slice(-2).join('/')
              : path
        return name + '  +' + f.added + ' −' + f.removed
      })
      .join('\n')
  }
  if (c.tool) return [c.tool.name, workToolTarget(c.tool.name, c.tool.target)].filter(Boolean).join(' · ')
  return last
}

function durationOf(c: WorkCard, now: number) {
  return c.startedAt && (c.state === 'working' || c.endedAt)
    ? { duration: elapsed((c.endedAt ?? now) - c.startedAt) }
    : {}
}
function baseRow(l: Lists, rooms: ChannelSnapshot, c: WorkCard, now: number) {
  const chat = { hostId: c.hostId, sessionId: c.sessionId }
  const session = l.sessions[c.hostId]?.find((s) => s.sessionId === c.sessionId)
  const members = l.teams?.members ?? []
  const owner = rooms.sessions.find((s) => same(s, c))
  const bot = memberOf(members, c) ?? members.find((m) => m.id === owner?.memberId)
  const title = cleanChatTitle(session?.title, true)
  const name = bot?.name ?? title ?? session?.agent
  const task = cleanChatTitle(c.task) ?? (bot ? title : undefined)
  const row: FloorRow = {
    key: JSON.stringify([c.hostId, c.sessionId]),
    state: c.state,
    title: [name, task !== name && task].filter(Boolean).join(' · '),
    chat,
    failed: !!c.failed,
    ...durationOf(c, now),
    detail: '',
  }
  const last = plainPreview(session?.lastMessage ?? '', 200)
  const root = l.trees[c.hostId]?.repos.flatMap((r) => r.worktrees).find((w) => w.id === session?.worktreeId)?.rootPath
  return { row, last, session, root }
}
function browserFor(l: Lists, c: WorkCard) {
  const spaces = (l.browser?.spaces ?? []).filter((s) => same(s.session, c))
  const space = spaces.find((s) => s.state === 'waiting') ?? spaces.find((s) => s.running) ?? spaces.at(-1)
  return space
}
export function floorRows(l: Lists, rooms: ChannelSnapshot, cards: WorkCard[], now: number): FloorRow[] {
  const jobs = (l.videos ?? []).filter((j) => !isVideoJobOver(j.status))
  const used = new Set<string>()
  const rows = cards.map((c): FloorRow => {
    const { row, last, session, root } = baseRow(l, rooms, c, now)
    const space = browserFor(l, c)
    const job = jobs.find((j) => same(j.session, c))
    if (session?.terminalId) return { ...row, terminal: session.terminalId, detail: last }
    if (c.state === 'attention') {
      if (job) used.add(job.id)
      return {
        ...row,
        detail:
          c.ask && !/^\s*(?:\{|\[\s*\{|(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+)/.test(c.ask) ? plainPreview(c.ask, 160) : '',
      }
    }
    if (c.state === 'working') {
      if (space?.state === 'waiting') {
        if (job) used.add(job.id)
        return { ...row, state: 'attention', space: space.id, detail: space.name }
      }
      if (job) {
        used.add(job.id)
        return { ...row, video: job }
      }
      if (space?.state === 'agent' && (space.running || (space.last && now - space.last.at < 30000)))
        return {
          ...row,
          space: space.id,
          detail: [space.last?.site ?? space.name, space.last?.do].filter(Boolean).join(' · '),
        }
    }
    return { ...row, detail: details(c, root, last) }
  })
  for (const video of jobs)
    if (!used.has(video.id))
      rows.push({ key: 'video:' + video.id, state: 'working', title: '', detail: '', failed: false, video })
  return rows
}

/** What the card counts as: its state now, or the last one seen before the connection dropped. */
export const floorState = (row: FloorRow): WorkState => (row.state === 'unknown' ? (row.last ?? 'unknown') : row.state)

/** The host's session summary disappears on disconnect. Keep only cards still reported by the server. */
export function retainFloor(rows: FloorRow[], previous: FloorRow[], online: boolean) {
  const byKey = new Map(previous.map((row) => [row.key, row]))
  return rows.map((row): FloorRow => {
    if (row.state === 'done' || (online && row.state !== 'unknown')) return row
    const kept = byKey.get(row.key) ?? row
    const last = kept.state === 'unknown' ? kept.last : kept.state
    return { ...kept, state: 'unknown', ...(last ? { last } : {}) }
  })
}
