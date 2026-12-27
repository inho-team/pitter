import { channelsAt, changes, persistChannels, receiveChannel } from './replica-channels.js'
import { emptyChannels, type ChannelSnapshot } from '@pitter/protocol'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { DatabaseSync } from 'node:sqlite'
import { decode, edit, tables, merge, visible, type Document, type Kind, type Row } from './replica-state.js'
import type { transactions } from './transactions.js'

function ticketNumber(db: DatabaseSync) {
  const next = Number(
    db
      .prepare(
        "SELECT MAX(COALESCE((SELECT next FROM counters WHERE id='ticket'),1),COALESCE(MAX(number)+1,1)) AS n FROM tickets",
      )
      .get()!.n,
  )
  db.prepare("INSERT OR REPLACE INTO counters(id,value,created_at) VALUES('ticket',?,0)").run(
    JSON.stringify({ id: 'ticket', next: next + 1 }),
  )
  return next
}

function materialize(db: DatabaseSync, doc: Document) {
  // Table names come from the validated enum. Only device-local bindings survive from this computer.
  const { kind, id } = doc
  if (!tables.some((t) => t === kind)) return
  if (kind === 'rooms' || kind === 'messages') throw Error('Channel update outside a batch')
  if (doc.deleted) {
    db.prepare(`DELETE FROM ${kind} WHERE id=?`).run(id)
    return
  }
  const old = JSON.parse(String(db.prepare(`SELECT value FROM ${kind} WHERE id=?`).get(id)?.value ?? '{}')) as Row
  const fields = visible(doc)
  let row: Row = { ...fields, id }
  if (kind === 'tickets')
    Object.assign(row, {
      number: old.number ?? ticketNumber(db),
      workspace: old.workspace,
      session: old.session,
      runId: old.runId,
      dispatch: old.dispatch,
    })
  if (kind === 'members') Object.assign(row, { session: old.session, works: old.works, effort: old.effort })
  if (kind === 'teams') row.defaultSpace = old.defaultSpace ?? null
  if (kind === 'workflows') {
    const { graph, ...shared } = row
    // Receiving an edited workflow never authorizes execution on this computer.
    row = { ...shared, ...(graph as Row), on: false }
  }
  db.prepare(
    `INSERT INTO ${kind}(id,value,created_at) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET value=excluded.value,created_at=excluded.created_at`,
  ).run(id, JSON.stringify(row), Number(row.createdAt ?? row.updatedAt))
}

export function replica(db: DatabaseSync, tx: ReturnType<typeof transactions>) {
  const get = db.prepare('SELECT doc FROM replica_state WHERE kind=? AND id=?')
  const save = db.prepare('INSERT OR REPLACE INTO replica_state(kind,id,doc) VALUES (?,?,?)')
  const listeners = new Set<(changed: Set<Kind>) => void>()
  const read = (kind: Kind, id: string): Document | undefined => {
    const row = get.get(kind, id)
    return row ? (JSON.parse(String(row.doc)) as Document) : undefined
  }
  let identity = String(db.prepare('SELECT author FROM replica_identity').get()?.author ?? '')
  function write(doc: Document) {
    save.run(doc.kind, doc.id, JSON.stringify(doc))
  }
  function enable() {
    if (identity) return identity
    const author = randomUUID()
    tx.transaction(() => {
      db.prepare('INSERT INTO replica_identity VALUES(1,?)').run(author)
      for (const kind of tables) {
        for (const row of db.prepare(`SELECT id,value FROM ${kind} ORDER BY created_at,rowid`).iterate()) {
          const value = JSON.parse(String(row.value))
          if (kind === 'knowledge_answers' && value.status === 'running') continue
          write(edit(author, kind, String(row.id), undefined, value))
        }
      }
      changes(emptyChannels(), channelsAt(db), (kind, id, row) => write(edit(author, kind, id, undefined, row)))
    })
    identity = author
    for (const listener of listeners) listener(new Set())
    return author
  }
  function local(kind: Kind, id: string, json: string | undefined, commit: () => void) {
    if (!identity) return commit()
    const action = () => {
      const before = read(kind, id)
      const row = json ? JSON.parse(json) : undefined
      if (kind === 'knowledge_answers' && row?.status === 'running') {
        commit()
        return
      }
      const next = edit(identity, kind, id, before, row)
      commit()
      if (next !== before) write(next)
    }
    if (db.isTransaction) action()
    else
      tx.transaction(() => {
        action()
      })
  }
  function localChannels(next: ChannelSnapshot, commit: () => void) {
    if (!identity) return commit()
    const action = () => {
      changes(channelsAt(db), next, (kind, id, row) => local(kind, id, JSON.stringify(row), () => {}))
      commit()
    }
    if (db.isTransaction) action()
    else
      tx.transaction(() => {
        action()
      })
  }
  function page(cursor: number) {
    const items: Document[] = []
    let bytes = 0
    for (const row of db
      .prepare('SELECT seq,doc FROM replica_state WHERE seq>? ORDER BY seq LIMIT 32')
      .iterate(cursor)) {
      const text = String(row.doc)
      bytes += Buffer.byteLength(text)
      if (items.length && bytes > 4 * 1024 * 1024) break
      items.push(JSON.parse(text) as Document)
      cursor = Number(row.seq)
    }
    return { cursor, items }
  }
  function documents(kind: Kind) {
    return db
      .prepare('SELECT doc FROM replica_state WHERE kind=?')
      .all(kind)
      .map((row) => JSON.parse(String(row.doc)) as Document)
  }
  function publish(kind: 'topics' | 'sources' | 'chunks' | 'projects', id: string, value?: Row) {
    local(kind, id, JSON.stringify(value), () => {})
  }
  function apply(batch: unknown[]) {
    if (!identity || batch.length > 32) throw Error('Invalid replica batch')
    const changed = new Set<Kind>()
    tx.transaction(() => {
      let channels: ChannelSnapshot | undefined
      for (const item of batch) {
        const incoming = decode(item)
        const previous = read(incoming.kind, incoming.id)
        const next = previous ? decode(merge(previous, incoming)) : incoming
        if (isDeepStrictEqual(previous, next)) continue
        write(next)
        if (previous && next.deleted === previous.deleted && isDeepStrictEqual(visible(previous), visible(next)))
          continue
        if (next.kind === 'rooms' || next.kind === 'messages') {
          channels ??= channelsAt(db)
          receiveChannel(channels, next.kind, next.id, visible(next))
        } else materialize(db, next)
        changed.add(next.kind)
      }
      if (channels) persistChannels(db, channels)
    })
    if (changed.size) for (const listener of listeners) listener(changed)
  }
  type Conflict = { kind: Kind; id: string; label: string; field: string; values: unknown[]; deleted: boolean }
  let cached: { seq: number; conflicts: Conflict[] } | undefined
  function conflicts() {
    const seq = Number(db.prepare('SELECT MAX(seq) AS seq FROM replica_state').get()?.seq ?? 0)
    if (cached?.seq === seq) return structuredClone(cached.conflicts)
    const result: Conflict[] = []
    for (const row of db.prepare("SELECT doc FROM replica_state WHERE kind!='chunks'").iterate()) {
      const doc = JSON.parse(String(row.doc)) as Document
      const { kind, id, fields, deleted } = doc
      const item = visible(doc)
      const label = String(item.title ?? item.name ?? id)
      for (const [field, dots] of Object.entries(fields)) {
        if (field === 'updatedAt') continue
        if (deleted || dots.some((d) => !isDeepStrictEqual(d.value, dots[0]!.value)))
          result.push({ kind, id, label, field, values: dots.map((d) => d.value), deleted })
      }
    }
    if (!db.isTransaction) cached = { seq, conflicts: structuredClone(result) }
    return result
  }
  function ownsWorkflow(id: string) {
    if (!identity) return true
    const doc = read('workflows', id)
    // The creator owns automatic triggers. Syncing a graph cannot transfer permission to run it.
    return !!doc && !doc.deleted && doc.fields.ownerId?.length === 1 && doc.fields.ownerId[0]?.author === identity
  }
  return {
    enable,
    read,
    documents,
    publish,
    identity: () => identity,
    local,
    localChannels,
    page,
    apply,
    conflicts,
    ownsWorkflow,
    onChange: (fn: (changed: Set<Kind>) => void) => listeners.add(fn),
  }
}
export type Replica = ReturnType<typeof replica>
