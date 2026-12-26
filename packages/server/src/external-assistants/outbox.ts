import { TaskEvent } from '@pitter/protocol'
import type { ExternalAssistantAdapter } from './adapter.js'
import type { AssistantStore } from './store.js'

export class Outbox {
  constructor(
    private readonly store: AssistantStore,
    private readonly adapter: ExternalAssistantAdapter,
  ) {}
  read(cursor: number) {
    const { db, id } = this.store
    const rows = db
      .prepare('SELECT cursor,payload FROM external_events WHERE adapter=? AND cursor>? ORDER BY cursor LIMIT 100')
      .all(id, cursor)
    return {
      cursor: Number(rows.at(-1)?.cursor ?? cursor),
      events: rows.map((row) => TaskEvent.parse(JSON.parse(String(row.payload)))),
    }
  }
  ack(cursor: number) {
    const { db, id } = this.store
    db.prepare('UPDATE external_events SET acked=? WHERE adapter=? AND cursor<=? AND acked IS NULL').run(
      Date.now(),
      id,
      cursor,
    )
  }
  async flush() {
    if (!this.adapter.capabilities.supportsDirectReply) return
    const { db, id } = this.store
    const row = db
      .prepare(
        `SELECT e.* FROM external_events e WHERE adapter=? AND delivered IS NULL AND retry<=?
          AND NOT EXISTS (SELECT 1 FROM external_events older WHERE older.adapter=e.adapter
            AND older.task=e.task AND older.seq<e.seq AND older.delivered IS NULL)
          ORDER BY cursor LIMIT 1`,
      )
      .get(id, Date.now())
    if (!row) return
    const event = TaskEvent.parse(JSON.parse(String(row.payload)))
    const thread = this.store.row(event.taskId)?.thread ?? undefined
    try {
      if (event.question) await this.adapter.requestClarification(event, thread)
      else await this.adapter.sendUpdate(event, thread)
      db.prepare('UPDATE external_events SET delivered=? WHERE cursor=?').run(Date.now(), row.cursor!)
    } catch {
      const retry = Date.now() + Math.min(300000, 1000 * 2 ** Number(row.attempts))
      db.prepare('UPDATE external_events SET retry=?,attempts=attempts+1 WHERE cursor=?').run(retry, row.cursor!)
    }
  }
}
