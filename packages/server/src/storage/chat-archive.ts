import { createHash } from 'node:crypto'
import { emptyChannels, type AgentHistoryCursor, type AgentItem, type SessionBinding } from '@pitter/protocol'
import type { Store } from './store.js'

type Chat = {
  hostId: string
  sessionId: string
  worktreeId: string | null
  agent: string | null
  kind: 'chat' | 'terminal'
}
type Sources = {
  summaries(): { id: string; state: string }[]
  worktrees(id: string): Promise<{
    repos: { id: string; path: string; hidden: boolean }[]
    worktrees: { id: string; repoId: string; path: string; branch: string }[]
    truncated: boolean
  }>
  openAgents(
    id: string,
  ): Promise<{ agents: (Omit<Chat, 'hostId' | 'sessionId'> & { sessionId: string | null })[]; truncated: boolean }>
}
type Reader = {
  page(
    host: string,
    session: string,
    cursor?: AgentHistoryCursor,
  ): Promise<{
    items: AgentItem[]
    older?: AgentHistoryCursor | undefined
    providerId?: string | undefined
    incomplete: boolean
  }>
  image(host: string, session: string, item: AgentItem, index: number): Promise<string | undefined>
  terminal(
    host: string,
    id: string,
  ): Promise<{ limited: boolean; entries: { kind: string; text?: string; role?: string; shortened: boolean }[] }>
}

function savedBindings(store: Store) {
  const chat = ({ hostId, sessionId, worktreeId }: SessionBinding): Chat => ({
    hostId,
    sessionId,
    worktreeId,
    kind: 'chat',
    agent: null,
  })
  const assistant = [...store.assistant.list(), ...store.getSetting<SessionBinding[]>('assistant.past', [])].map(chat)
  const bots = store.members.list().flatMap(({ id, engine, session, works }) =>
    [...(session ? [session] : []), ...(works ?? [])].map((binding) => ({
      ...chat(binding),
      memberId: id,
      agent: engine,
    })),
  )
  return [...assistant, ...bots]
}

function localRecords(store: Store) {
  const { rooms, messages, sessions } = store.getSetting('pitter.channels.v1', emptyChannels())
  const tasks = store.tasks.list().map(({ id, hostId, worktreeId, sessionId, agent, body, terminal }) => ({
    id,
    hostId,
    worktreeId,
    sessionId,
    agent,
    body,
    kind: terminal ? ('terminal' as const) : ('chat' as const),
  }))
  return {
    type: 'pitter',
    version: 1,
    rooms: rooms.map(({ id, name }) => ({ id, name })),
    messages: messages.map(({ id, roomId, threadId, author, text, at, sessionId }) => ({
      id,
      roomId,
      threadId,
      author,
      text,
      at,
      sessionId,
    })),
    sessions: sessions.map(({ hostId, worktreeId, sessionId, agent, roomId, threadId, memberId }) => ({
      hostId,
      worktreeId,
      sessionId,
      agent,
      roomId,
      threadId,
      memberId,
      kind: 'chat' as const,
    })),
    tasks,
    bindings: savedBindings(store),
    visuals: messages.flatMap(
      (m) => m.parts?.filter((p) => p.kind === 'visual').map((p) => ({ id: m.id, file: p.file })) ?? [],
    ),
  }
}

const gap = (reason: string, source: object) => ({ type: 'gap' as const, reason, ...source })
async function* attachments(chat: Chat, item: AgentItem, reader: Reader, signal: AbortSignal) {
  const { hostId, sessionId, worktreeId } = chat
  const names = item.files ?? []
  for (let index = 0; index < Math.max(names.length, item.images ?? 0); index++) {
    signal.throwIfAborted()
    const source = { hostId, sessionId, itemId: item.id, index, name: names[index] ?? 'image' }
    const data =
      worktreeId && index < (item.images ?? 0)
        ? await reader.image(hostId, sessionId, item, index).catch(() => undefined)
        : undefined
    if (!data || Buffer.from(data, 'base64').toString('base64') !== data) yield gap('attachment', source)
    else
      yield {
        type: 'attachment' as const,
        ...source,
        data,
        sha256: createHash('sha256').update(data, 'base64').digest('hex'),
      }
  }
  for (const part of item.parts ?? [])
    if (part.kind === 'visual') yield gap('visual', { hostId, sessionId, itemId: item.id, file: part.file })
}

async function* history(chat: Chat, reader: Reader, signal: AbortSignal) {
  const { hostId, sessionId } = chat
  const source = { hostId, sessionId }
  if (chat.kind === 'terminal') {
    yield { type: 'chat' as const, ...chat }
    yield gap('provider', source)
    const tail = await reader.terminal(hostId, sessionId)
    if (tail.limited || tail.entries.some((row) => row.shortened)) yield gap('truncated', source)
    yield {
      type: 'page' as const,
      ...source,
      items: tail.entries.map(({ kind, role, text }) => ({ kind, role, text })),
    }
    return
  }
  let cursor: AgentHistoryCursor | undefined
  let page = await reader.page(hostId, sessionId)
  yield { type: 'chat' as const, ...chat, providerId: page.providerId }
  if (!page.providerId) yield gap('provider', source)
  for (;;) {
    signal.throwIfAborted()
    if (page.incomplete) yield gap('truncated', { ...source, cursor })
    const items = page.items.map(({ id, kind, text, revision, observedAt, sequence, files }) => ({
      id,
      kind,
      text,
      revision,
      observedAt,
      sequence,
      files,
    }))
    yield { type: 'page' as const, ...source, items }
    const stuck = page.older && cursor && (page.older.epoch !== cursor.epoch || page.older.sequence >= cursor.sequence)
    // Read at most one older page while copying this page's images.
    const older = page.older && !stuck ? reader.page(hostId, sessionId, page.older).catch(() => undefined) : undefined
    for (const item of page.items) {
      if (item.kind === 'unknown') yield gap('unknown', { ...source, itemId: item.id })
      yield* attachments(chat, item, reader, signal)
    }
    if (stuck) yield gap('cursor', source)
    if (!older) return
    cursor = page.older
    const next = await older
    if (!next) {
      yield gap('history', { ...source, cursor })
      return
    }
    page = next
  }
}

async function* device(hostId: string, saved: Chat[], hosts: Sources, reader: Reader, signal: AbortSignal) {
  const [places, open] = await Promise.allSettled([hosts.worktrees(hostId), hosts.openAgents(hostId)])
  if (places.status === 'rejected') yield gap('projects', { hostId })
  else {
    const { repos, worktrees, truncated } = places.value
    if (truncated) yield gap('projects', { hostId })
    yield {
      type: 'projects' as const,
      hostId,
      repos: repos.map(({ id, path, hidden }) => ({ id, path, hidden })),
      worktrees: worktrees.map(({ id, repoId, path, branch }) => ({ id, repoId, path, branch })),
    }
  }
  const chats = new Map(saved.map((c) => [c.sessionId, c]))
  if (open.status === 'rejected') yield gap('sessions', { hostId })
  else {
    if (open.value.truncated) yield gap('sessions', { hostId })
    for (const { sessionId, worktreeId, agent, kind } of open.value.agents) {
      if (!sessionId) yield gap('unnamed', { hostId, worktreeId })
      else chats.set(sessionId, { hostId, sessionId, worktreeId, agent, kind })
    }
  }
  const trees = new Set(places.status === 'fulfilled' ? places.value.worktrees.map((w) => w.id) : [])
  for (const chat of chats.values()) {
    signal.throwIfAborted()
    if (!chat.sessionId || !chat.worktreeId || !trees.has(chat.worktreeId)) {
      yield gap('location', { hostId, sessionId: chat.sessionId, worktreeId: chat.worktreeId })
      continue
    }
    const { sessionId, worktreeId, agent, kind } = chat
    try {
      yield* history({ hostId, sessionId, worktreeId, agent, kind }, reader, signal)
    } catch {
      signal.throwIfAborted()
      yield gap('history', { hostId, sessionId: chat.sessionId, worktreeId: chat.worktreeId })
    }
  }
}

async function* records(store: Store, hosts: Sources, reader: Reader, signal: AbortSignal) {
  const local = localRecords(store)
  const devices = hosts.summaries().map(({ id, state }) => ({ id, connected: state === 'connected' }))
  yield { ...local, devices, type: 'pitter' as const }
  for (const visual of local.visuals) yield gap('visual', visual)
  const saved = [...local.bindings, ...local.sessions, ...local.tasks]
  for (const chat of saved)
    if (!devices.some((d) => d.id === chat.hostId))
      yield gap('unregistered', { hostId: chat.hostId, sessionId: chat.sessionId })
  for (const { id, connected } of devices) {
    signal.throwIfAborted()
    if (!connected) yield gap('offline', { hostId: id })
    else
      yield* device(
        id,
        saved.filter((c) => c.hostId === id),
        hosts,
        reader,
        signal,
      )
  }
}

export async function* archiveLines(store: Store, hosts: Sources, reader: Reader, signal: AbortSignal) {
  const hash = createHash('sha256')
  const counts = { chats: 0, messages: 0, attachments: 0, gaps: 0 }
  let pending = ''
  for await (const record of records(store, hosts, reader, signal)) {
    if (record.type === 'pitter') counts.messages += record.messages.length
    if (record.type === 'page') counts.messages += record.items.length
    if (record.type === 'chat') counts.chats++
    if (record.type === 'attachment') counts.attachments++
    if (record.type === 'gap') counts.gaps++
    const line = JSON.stringify(record) + '\n'
    hash.update(line)
    pending += line
    if (record.type === 'pitter' || pending.length >= 65536) {
      yield pending
      pending = ''
    }
  }
  if (pending) yield pending
  signal.throwIfAborted()
  yield JSON.stringify({ type: 'end', ...counts, complete: counts.gaps === 0, sha256: hash.digest('hex') }) + '\n'
}
