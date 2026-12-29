import type { DatabaseSync } from 'node:sqlite'
import type { Document, Kind } from './replica-state.js'
import type { transactions } from './transactions.js'

// A new link can carry an old snapshot, even after every current neighbor acknowledged the deletion.
// Keep the causal clock and original sequence for bootstrap, without retaining a full document.
const history = `(SELECT seq,kind,id,doc FROM replica_state UNION ALL
 SELECT seq,kind,id,json_object('kind',kind,'id',id,'clock',json(clock),'deleted',json('true'),'fields',json('{}')) AS doc
 FROM replica_deletions)`
const compactable = "json_extract(doc,'$.deleted')=1 AND json_extract(doc,'$.fields')='{}'"

export function replicaHistory(db: DatabaseSync, tx: ReturnType<typeof transactions>) {
  const get = db.prepare(`SELECT doc FROM ${history} WHERE kind=? AND id=?`)
  const save = db.prepare('INSERT OR REPLACE INTO replica_state(kind,id,doc) VALUES (?,?,?)')
  const clear = db.prepare('DELETE FROM replica_deletions WHERE kind=? AND id=?')
  function read(kind: Kind, id: string): Document | undefined {
    const row = get.get(kind, id)
    return row ? JSON.parse(String(row.doc)) : undefined
  }
  function write(doc: Document) {
    if (doc.deleted) clear.run(doc.kind, doc.id)
    save.run(doc.kind, doc.id, JSON.stringify(doc))
  }
  function compact(through: number) {
    if (through <= 0) return
    tx.transaction(() => {
      const rows = db
        .prepare(`SELECT seq FROM replica_state WHERE seq<=? AND ${compactable} ORDER BY seq LIMIT 128`)
        .all(through)
      if (!rows.length) return
      const end = Number(rows.at(-1)!.seq)
      db.prepare(
        `INSERT INTO replica_deletions(seq,kind,id,clock) SELECT seq,kind,id,json_extract(doc,'$.clock') FROM replica_state WHERE seq<=? AND ${compactable}`,
      ).run(end)
      db.prepare(`DELETE FROM replica_state WHERE seq<=? AND ${compactable}`).run(end)
    })
  }
  function page(cursor: number) {
    const items: Document[] = []
    let bytes = 0
    for (const row of db.prepare(`SELECT seq,doc FROM ${history} WHERE seq>? ORDER BY seq LIMIT 32`).iterate(cursor)) {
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
      .prepare(`SELECT doc FROM ${history} WHERE kind=?`)
      .all(kind)
      .map((row) => JSON.parse(String(row.doc)) as Document)
  }
  return { read, write, page, documents, compact }
}
