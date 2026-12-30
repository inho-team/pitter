import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { TaskEvent, type TaskRequest } from '@pitter/protocol'

export type Row = {
  task: string
  internal: string
  thread: string | null
  latest: string | null
  version: number | null
}
export class AssistantStore {
  constructor(
    readonly db: DatabaseSync,
    readonly id: string,
    scope = id,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS external_assistants(
        adapter TEXT PRIMARY KEY, scope TEXT NOT NULL, cursor TEXT
      );
      CREATE TABLE IF NOT EXISTS external_tasks(
        adapter TEXT NOT NULL, task TEXT NOT NULL, internal TEXT UNIQUE NOT NULL,
        external_ref TEXT, thread TEXT, ticket TEXT, latest TEXT, version INTEGER,
        active INTEGER DEFAULT 1, PRIMARY KEY(adapter, task)
      );
      CREATE TABLE IF NOT EXISTS external_events(
        cursor INTEGER PRIMARY KEY, adapter TEXT NOT NULL, task TEXT NOT NULL, seq INTEGER NOT NULL,
        payload TEXT NOT NULL, attempts INTEGER DEFAULT 0, retry INTEGER DEFAULT 0,
        delivered INTEGER, acked INTEGER, UNIQUE(adapter, task, seq)
      );
      CREATE TABLE IF NOT EXISTS external_questions(
        adapter TEXT NOT NULL, task TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER,
        answered INTEGER, PRIMARY KEY(adapter, task, id)
      );
      CREATE TABLE IF NOT EXISTS external_reads(
        digest BLOB PRIMARY KEY, expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS expired_reads ON external_reads(expires);
      CREATE INDEX IF NOT EXISTS pending_tasks ON external_tasks(adapter, active);
      CREATE INDEX IF NOT EXISTS pending_events ON external_events(adapter, delivered, cursor);
    `)
    db.prepare('INSERT OR IGNORE INTO external_assistants(adapter,scope) VALUES(?,?)').run(id, scope)
    if (db.prepare('SELECT scope FROM external_assistants WHERE adapter=?').get(id)?.scope !== scope)
      throw new Error('Use a different adapter ID for this target.')
  }
  claimRead(digest: Buffer, expires: number, now: number) {
    this.db.prepare('DELETE FROM external_reads WHERE expires<?').run(now)
    return this.db.prepare('INSERT OR IGNORE INTO external_reads VALUES(?,?)').run(digest, expires).changes === 1
  }
  reserve(q: TaskRequest) {
    return (
      this.db
        .prepare(
          `INSERT INTO external_tasks(adapter,task,internal,external_ref,thread)
      VALUES(?,?,?,?,?) ON CONFLICT(adapter,task) DO NOTHING`,
        )
        .run(this.id, q.id, randomUUID(), JSON.stringify(q.externalRef), q.externalRef.threadId ?? null).changes === 1
    )
  }
  link(task: string, ticket: string) {
    this.db.prepare('UPDATE external_tasks SET ticket=? WHERE adapter=? AND task=?').run(ticket, this.id, task)
  }
  row(task: string) {
    return this.db.prepare('SELECT * FROM external_tasks WHERE adapter=? AND task=?').get(this.id, task) as
      Row | undefined
  }
  active() {
    return this.db.prepare('SELECT * FROM external_tasks WHERE adapter=? AND active=1').all(this.id) as Row[]
  }
  latest(task: string) {
    const raw = this.row(task)?.latest
    return raw ? TaskEvent.parse(JSON.parse(raw)) : undefined
  }
  append(task: string, data: Omit<TaskEvent, 'taskId' | 'createdAt' | 'seq'>, version?: number) {
    const event = TaskEvent.parse({
      ...data,
      taskId: task,
      createdAt: Date.now(),
      seq: (this.latest(task)?.seq ?? 0) + 1,
    })
    const payload = JSON.stringify(event)
    const active = Number(['queued', 'running', 'needs_input'].includes(event.status))
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare('UPDATE external_tasks SET latest=?,version=?,active=? WHERE adapter=? AND task=?')
        .run(payload, version ?? null, active, this.id, task)
      this.db
        .prepare('INSERT INTO external_events(adapter,task,seq,payload) VALUES(?,?,?,?)')
        .run(this.id, task, event.seq, payload)
      if (event.question)
        this.db
          .prepare('INSERT INTO external_questions VALUES(?,?,?,?,NULL)')
          .run(this.id, task, event.question.id, event.question.expiresAt ?? null)
      this.db.exec('COMMIT')
      return event
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  claim(task: string, question: string) {
    const now = Date.now()
    return (
      this.db
        .prepare(
          'UPDATE external_questions SET answered=? WHERE adapter=? AND task=? AND id=? AND answered IS NULL AND expires>?',
        )
        .run(now, this.id, task, question, now).changes === 1
    )
  }
  release(task: string, question: string) {
    this.db
      .prepare('UPDATE external_questions SET answered=NULL WHERE adapter=? AND task=? AND id=?')
      .run(this.id, task, question)
  }
}
