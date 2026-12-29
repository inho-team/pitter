import type { Store } from './store.js'
import type { ArchivedChat, ArchivedConversation, ImportedArchive, ImportReport } from './import-chats-schema.js'
import { check, key, validate } from './import-chats-validate.js'

export { ImportError } from './import-chats-validate.js'
export type {
  ArchiveGap,
  ArchiveLocal,
  ArchiveProjects,
  ArchivedChat,
  ArchivedConversation,
  ImportedArchive,
  ImportReport,
} from './import-chats-schema.js'

const index = 'archive.v1.chats'
const archives = 'archive.v1.archives'
const prefix = 'archive.v1.chat.'
export function listImportedChats(store: Store): ArchivedChat[] {
  return store.getSetting(index, [])
}
export function readImportedChat(store: Store, hostId: string, sessionId: string): ArchivedConversation | undefined {
  return store.getSetting(prefix + key(hostId, sessionId), undefined)
}
export function listImportedArchives(store: Store): ImportedArchive[] {
  return store.getSetting<string[]>(archives, []).map((hash) => {
    const archive = store.getSetting<ImportedArchive | undefined>('archive.v1.' + hash, undefined)
    check(archive)
    return archive
  })
}

function identities() {
  const rows = new Map<string, string>()
  function remember(type: string, id: string, data: unknown) {
    const name = key(type, id)
    const json = JSON.stringify(data)
    check(!rows.has(name) || rows.get(name) === json)
    rows.set(name, json)
  }
  return ({ local, projects }: ImportedArchive) => {
    for (const kind of ['rooms', 'messages', 'tasks'] as const)
      for (const row of local[kind]) remember(kind, row.id, row)
    for (const row of local.sessions) remember('session', key(row.hostId, row.sessionId), row)
    for (const p of projects) {
      for (const repo of p.repos) remember('repo', key(p.hostId, repo.id), repo)
      for (const tree of p.worktrees) remember('tree', key(p.hostId, tree.id), tree)
    }
  }
}

export async function importChats(store: Store, stream: ReadableStream<Uint8Array>): Promise<ImportReport> {
  const { archive, chats } = await validate(stream)
  const { report } = archive
  store.transaction(() => {
    const ids = store.getSetting<string[]>(archives, [])
    if (ids.includes(report.sha256)) return
    const remember = identities()
    listImportedArchives(store).forEach(remember)
    remember(archive)
    const summaries = listImportedChats(store)
    for (const chat of chats) {
      const previous = readImportedChat(store, chat.hostId, chat.sessionId)
      if (previous) {
        check(JSON.stringify(previous) === JSON.stringify(chat))
        continue
      }
      const { items: _items, attachments: _attachments, gaps: _gaps, ...summary } = chat
      summaries.push(summary)
      store.setSetting(prefix + key(chat.hostId, chat.sessionId), chat)
    }
    store.setSetting(index, summaries)
    store.setSetting('archive.v1.' + report.sha256, archive)
    store.setSetting(archives, [...ids, report.sha256])
  })
  return report
}
