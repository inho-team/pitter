import { createHash, randomUUID } from 'node:crypto'
import {
  cleanChatTitle,
  PastSessionRequest,
  resumeArgv,
  type PastSession,
  type PastSessionResult,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import { LocalHistory } from '../agents/local-session-history.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { TERMINAL_PREFIX } from '../shared/terminal-id.js'
import { listImportedChats } from '../storage/import-chats.js'
import type { Store } from '../storage/store.js'
import type { Terminals } from '../terminals/terminals.js'
import { deleteTranscript, transcripts, unchanged, type Transcript } from './provider-transcripts.js'

type Services = {
  hosts: Pick<HostsService, 'localProjects' | 'localSessions' | 'router'>
  store: Store
  terminals: Pick<Terminals, 'launch' | 'sessions'>
}
type Target = Extract<PastSessionResult, { action: 'chat' | 'terminal' }>
type Row = {
  agent: string
  title: string
  updatedAt: number
  providerId?: string | undefined
  chat?: string
  transcript?: Transcript
  live?: Target
  uncertain?: boolean
  archived?: boolean
  messages: boolean
}
const key = (agent: string, id: string) => JSON.stringify([agent, id])

function records(
  opts: Services,
  q: PastSessionRequest,
  cwd: string,
  files: Transcript[],
  sessions: Awaited<ReturnType<Terminals['sessions']>>,
) {
  const rows = new Map<string, Row>()
  const archived = new Set(
    listImportedChats(opts.store).flatMap((c) => (c.agent && c.providerId ? [key(c.agent, c.providerId)] : [])),
  )
  for (const transcript of files) {
    const id = key(transcript.agent, transcript.providerId)
    rows.set(id, { ...transcript, transcript, archived: archived.has(id) })
  }
  addChats(rows, opts, q, cwd)
  addTerminals(rows, sessions, q.worktreeId, cwd)
  for (const s of sessions) {
    if (!s.alive || !s.agent || s.resume || s.cwd !== cwd) continue
    const app = s.agent.app === 'claude-code' ? 'claude' : s.agent.app
    for (const r of rows.values()) if (!r.live && (!app || r.agent === app)) r.uncertain = true
  }
  return rows
}

function addChats(rows: Map<string, Row>, opts: Services, q: PastSessionRequest, cwd: string) {
  const current = new Map(opts.hosts.localSessions?.list(q.hostId).map((c) => [c.sessionId, c]))
  for (const s of new LocalHistory(opts.store).sessions.values()) {
    const { hostId, sessionId, worktreeId, agent, title, updatedAt } = s.summary
    const id = s.providerId ? key(agent, s.providerId) : JSON.stringify(['chat', agent, sessionId])
    const old = rows.get(id)
    if (hostId !== q.hostId || worktreeId !== q.worktreeId || s.cwd !== cwd) {
      if (old) old.uncertain = true
      continue
    }
    const chat = current.get(sessionId)
    const live: Target | undefined =
      chat && chat.status !== 'unknown' && chat.agent === agent && chat.worktreeId === worktreeId
        ? { action: 'chat', sessionId }
        : undefined
    rows.set(id, {
      ...old,
      agent,
      title,
      updatedAt,
      providerId: s.providerId,
      chat: sessionId,
      messages: s.count > 0,
      ...(live ? { live } : {}),
      uncertain: !!old?.uncertain || !!old?.chat || (!live && s.phase !== 'closed') || s.phase === 'uncertain',
    })
  }
}

function addTerminals(
  rows: Map<string, Row>,
  sessions: Awaited<ReturnType<Terminals['sessions']>>,
  worktreeId: string,
  cwd: string,
) {
  for (const s of sessions) {
    if (!s.resume) continue
    const [agent, , providerId] = s.resume
    const id = key(agent, providerId)
    const old = rows.get(id)
    if (s.cwd !== cwd || s.worktreeId !== worktreeId) {
      if (old && s.alive) old.uncertain = true
      continue
    }
    const entry: Row = old ?? { agent, providerId, title: s.title, updatedAt: Date.parse(s.createdAt), messages: true }
    if (s.alive) {
      if (entry.live) entry.uncertain = true
      entry.live = { action: 'terminal', terminalId: TERMINAL_PREFIX + s.id }
    }
    rows.set(id, entry)
  }
}

function describe(row: Row, id: string): PastSession {
  const argv = row.messages && row.providerId && resumeArgv(row.agent, row.providerId)
  return {
    id,
    agent: row.agent,
    title: cleanChatTitle(row.title) ?? row.agent,
    updatedAt: new Date(row.updatedAt).toISOString(),
    action: row.uncertain ? 'unknown' : row.live ? 'attach' : argv ? 'resume' : 'unavailable',
    deletable: !!row.transcript && !row.archived && !row.chat && !row.live && !row.uncertain,
  }
}

async function history(
  opts: Services,
  q: PastSessionRequest,
  salt: string,
  home?: string,
): Promise<PastSessionResult | undefined> {
  const { hostId, worktreeId, action } = q
  const projects = opts.hosts.localProjects(hostId)
  if (!projects) return
  const cwd = await projects.root(worktreeId)
  const files = await transcripts(cwd, home)
  const sessions = await opts.terminals.sessions(hostId)
  if ((await projects.root(worktreeId)) !== cwd || projects !== opts.hosts.localProjects(hostId)) return
  const items = Array.from(records(opts, q, cwd, files, sessions), ([key, row]) => {
    const id = createHash('sha256')
      .update(
        JSON.stringify([
          salt,
          hostId,
          worktreeId,
          cwd,
          key,
          row.chat,
          row.live,
          row.transcript?.path,
          row.transcript?.version,
        ]),
      )
      .digest('hex')
    return { row, summary: describe(row, id) }
  })
  if (action === 'list')
    return { action, sessions: items.map((i) => i.summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }
  const item = items.find((i) => i.summary.id === q.id)
  if (!item) return
  const { row, summary } = item
  if (action === 'delete') {
    if (summary.deletable && row.transcript && deleteTranscript(row.transcript)) return { action: 'deleted' }
    return
  }
  if (action === 'attach') return summary.action === 'attach' ? row.live : undefined
  if (summary.action !== 'resume' || !row.providerId) return
  const argv = resumeArgv(row.agent, row.providerId)
  if (!argv || (row.transcript && !unchanged(row.transcript))) return
  opts.hosts.router?.check(hostId, row.chat ?? row.providerId, row.agent)
  return { action: 'terminal', terminalId: await opts.terminals.launch(hostId, worktreeId, argv) }
}

// Both the desktop and the phone can act on the same record.
const locks = new WeakMap<Store, { salt: string; changing: Set<string> }>()
export function mountPastSessions(app: Hono, opts: Services, home?: string) {
  const guard = locks.get(opts.store) ?? { salt: randomUUID(), changing: new Set<string>() }
  locks.set(opts.store, guard)
  const { salt, changing } = guard
  app.post('/api/v1/past-sessions', async (c) => {
    c.header('Cache-Control', 'no-store')
    const request = PastSessionRequest.safeParse(await c.req.json().catch(() => null))
    if (!request.success) return c.json({ code: 'bad_request', message: 'Invalid history request.' }, 400)
    const action = request.data
    const key = action.action === 'delete' || action.action === 'resume' ? action.id : undefined
    if (key && changing.has(key)) return c.json({ code: 'conflict', message: 'Session is busy.' }, 409)
    if (key) changing.add(key)
    const result = await history(opts, action, salt, home)
      .catch(() => undefined)
      .finally(() => {
        if (key) changing.delete(key)
      })
    return result ? c.json(result) : c.json({ code: 'forbidden', message: 'Session history unavailable.' }, 403)
  })
}
