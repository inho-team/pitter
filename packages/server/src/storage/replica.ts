import { ticketEvents } from './ticket-events.js'
import { ticketChanges } from './ticket-activity.js'
import { replicaHistory } from './replica-history.js'
import { channelState, channelsAt, changes, persistChannels, receiveChannel } from './replica-channels.js'
import { isRetiredAgent, type Ticket, type ChannelSnapshot } from '@pitter/protocol'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { DatabaseSync } from 'node:sqlite'
import { decode, edit, tables, merge, visible, type Document, type Kind, type Row } from './replica-state.js'
import type { transactions } from './transactions.js'

// A full local replacement can remove or reorder rows. Keep the longest prefix already in rowid order.
function localPrefix(db: DatabaseSync, prior: Map<string, unknown>, next: ChannelSnapshot) {
  const remove = db.prepare('DELETE FROM channel_messages WHERE id=?')
  let index = 0
  for (const id of prior.keys()) {
    if (id === next.messages[index]?.id) index++
    else {
      remove.run(id)
      prior.delete(id)
    }
  }
}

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

function materialize(db: DatabaseSync, doc: Document, events: ReturnType<typeof ticketEvents>) {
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
  if (kind === 'tickets') {
    Object.assign(row, {
      number: old.number ?? ticketNumber(db),
      workspace: old.workspace,
      session: old.session,
      runId: old.runId,
      dispatch: old.dispatch,
    })
    const ticket = row as Ticket
    for (const event of ticketChanges(old.id ? (old as Ticket) : undefined, ticket, { kind: 'peer' }))
      events.append(id, event)
    events.importComments(ticket)
  }
  if (kind === 'members') {
    Object.assign(row, { session: old.session, works: old.works, effort: old.effort })
    if (isRetiredAgent(String(row.promptProfile))) row.promptProfile = 'antigravity'
    if (isRetiredAgent(String(row.engine))) {
      row.engine = 'antigravity'
      delete row.model
      delete row.effort
    }
  }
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

// Older clients stored only the first concurrent array in tickets. Replaying an unchanged
// replica document skips materialization, so repair that projection before the first local edit.
function restoreTicketComments(db: DatabaseSync, events: ReturnType<typeof ticketEvents>) {
  const rows = db.prepare(`SELECT r.id,r.doc,t.value FROM replica_state r JOIN tickets t ON t.id=r.id
    WHERE r.kind='tickets' AND json_extract(r.doc,'$.deleted')=0
      AND json_array_length(r.doc,'$.fields.comments')>1`)
  const update = db.prepare('UPDATE tickets SET value=? WHERE id=? AND value=?')
  for (const row of rows.iterate()) {
    const ticket = JSON.parse(String(row.value)) as Row
    const doc = JSON.parse(String(row.doc)) as Document
    if (!isDeepStrictEqual(ticket.comments, doc.fields.comments![0]!.value ?? undefined)) continue
    const { comments } = visible(doc)
    if (!isDeepStrictEqual(ticket.comments, comments)) {
      update.run(JSON.stringify({ ...ticket, comments }), String(row.id), String(row.value))
      events.importComments({ ...ticket, comments } as Ticket)
    }
  }
}

export function replica(db: DatabaseSync, tx: ReturnType<typeof transactions>) {
  const { read, write, page, documents, compact } = replicaHistory(db, tx)
  const listeners = new Set<(changed: Set<Kind>) => void>()
  let identity = String(db.prepare('SELECT author FROM replica_identity').get()?.author ?? '')
  const events = ticketEvents(db)
  if (identity)
    tx.transaction(() => {
      restoreTicketComments(db, events)
    })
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
      changes(channelsAt(db), (kind, id, row) => write(edit(author, kind, id, undefined, row)))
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
  function localChannels(next: ChannelSnapshot, appendedFrom?: number) {
    const action = () => {
      const delta = { ...next, messages: next.messages.slice(appendedFrom) }
      if (appendedFrom === undefined) {
        // Compatibility for explicit snapshots. The channel service already knows its committed prefix.
        const prior = new Map(channelsAt(db).messages.map((m) => [m.id, m]))
        if (new Set(next.messages.map((m) => m.id)).size !== next.messages.length)
          throw Error('Duplicate message ID in channel history')
        if (!identity) localPrefix(db, prior, next)
        delta.messages = next.messages.filter((m) => !isDeepStrictEqual(prior.get(m.id), m))
      }
      if (identity) {
        changes(delta, (kind, id, row) => local(kind, id, JSON.stringify(row), () => {}))
      }
      persistChannels(db, delta)
    }
    if (db.isTransaction) action()
    else
      tx.transaction(() => {
        action()
      })
  }
  function publish(kind: 'topics' | 'sources' | 'chunks' | 'projects', id: string, value?: Row) {
    local(kind, id, JSON.stringify(value), () => {})
  }
  function apply(batch: unknown[], isolate = false) {
    let rejected = 0
    if (!identity || batch.length > 32) throw Error('Invalid replica batch')
    const changed = new Set<Kind>()
    tx.transaction(() => {
      let channels: ChannelSnapshot | undefined
      for (const item of batch) {
        let incoming: Document
        try {
          incoming = decode(item)
        } catch (error) {
          if (!isolate) throw error
          rejected++
          continue
        }
        const previous = read(incoming.kind, incoming.id)
        let next: Document
        try {
          next = previous ? decode(merge(previous, incoming)) : incoming
        } catch (error) {
          if (!isolate) throw error
          rejected++
          continue
        }
        if (isDeepStrictEqual(previous, next)) continue
        write(next)
        if (previous && next.deleted === previous.deleted && isDeepStrictEqual(visible(previous), visible(next)))
          continue
        if (next.kind === 'rooms' || next.kind === 'messages') {
          channels ??= channelState(db)
          receiveChannel(channels, next.kind, next.id, visible(next))
        } else materialize(db, next, events)
        changed.add(next.kind)
      }
      if (channels) persistChannels(db, channels)
    })
    if (changed.size) for (const listener of listeners) listener(changed)
    return rejected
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
    compact,
    conflicts,
    ownsWorkflow,
    onChange: (fn: (changed: Set<Kind>) => void) => listeners.add(fn),
  }
}
export type Replica = ReturnType<typeof replica>
