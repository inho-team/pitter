import { DatabaseSync } from '../diagnostics/sync-sqlite.js'
import { chmodSync, closeSync, openSync } from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { TimelineEvent, type TimelinePage, type TimelineChat, type ComputerUse } from '@pitter/protocol'

const DAY = 86400000
const CHAT_MAX = 200
const TOTAL_MAX = 20000
const FILE_MAX = 200 * 1024 * 1024
// Leave room for SQLite to insert a bounded metadata row and split index pages
// before enforcing the committed size. SQLITE_FULL would otherwise roll back the trim.
const COMMITTED_MAX = FILE_MAX - 256 * 1024
type Options = {
  dir?: string | undefined
  now?: () => number
  log?: (line: string) => void
  uses?: () => ComputerUse[]
  max?: number
  perChat?: number
  maxBytes?: number
}

// Keep audit data out of replica state, settings exports and pre-upgrade backups.
export class ComputerTimeline {
  private db: DatabaseSync
  private timer: NodeJS.Timeout
  private now: () => number
  private closed = false
  constructor(private options: Options = {}) {
    this.now = options.now ?? Date.now
    const file = options.dir ? join(options.dir, 'computer-history.db') : ':memory:'
    if (options.dir) {
      closeSync(openSync(file, 'a', 0o600))
      chmodSync(file, 0o600)
    }
    const db = (this.db = new DatabaseSync(file))
    const pageSize = Number(db.prepare('PRAGMA page_size').get()?.page_size)
    db.exec(`PRAGMA secure_delete=ON; PRAGMA auto_vacuum=FULL; PRAGMA journal_mode=DELETE; PRAGMA temp_store=MEMORY;
 PRAGMA max_page_count=${Math.floor(FILE_MAX / pageSize)};
 CREATE TABLE IF NOT EXISTS history(seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, host TEXT NOT NULL, chat TEXT NOT NULL, session TEXT NOT NULL, event TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS history_chat ON history(chat,session,seq);
 CREATE TABLE IF NOT EXISTS retention(host TEXT PRIMARY KEY,days INTEGER NOT NULL);
 `)
    try {
      this.write(() => {
        this.clean()
        // A restart can introduce smaller limits even before the next action.
        this.db
          .prepare(
            `DELETE FROM history WHERE seq IN (
          SELECT seq FROM (SELECT seq, ROW_NUMBER() OVER (PARTITION BY chat,session ORDER BY seq DESC) AS n FROM history)
          WHERE n>?
        )`,
          )
          .run(options.perChat ?? CHAT_MAX)
        this.trim()
      })
    } catch (error) {
      db.close()
      throw error
    }
    this.timer = setInterval(() => {
      try {
        this.clean()
      } catch {
        this.options.log?.('Could not clean up app control history.')
      }
    }, 3600000)
    this.timer.unref()
  }
  close() {
    if (this.closed) return
    this.closed = true
    clearInterval(this.timer)
    this.db.close()
  }
  private days(host: string) {
    return Number(this.db.prepare('SELECT days FROM retention WHERE host=?').get(host)?.days ?? 7)
  }
  retain(host: string, days: number) {
    if (!Number.isInteger(days) || days < 1 || days > 30) throw Error('Invalid retention')
    this.write(() => {
      // Increasing retention must not revive rows hidden since the last hourly cleanup.
      this.clean()
      this.db.prepare('INSERT OR REPLACE INTO retention VALUES(?,?)').run(host, days)
      this.clean()
      this.trim()
    })
  }
  clean() {
    this.db
      .prepare(
        'DELETE FROM history WHERE at<=?-?*COALESCE((SELECT days FROM retention WHERE retention.host=history.host),7)',
      )
      .run(this.now(), DAY)
  }
  clear(chat?: TimelineChat) {
    if (chat) this.db.prepare('DELETE FROM history WHERE chat=? AND session=?').run(chat.hostId, chat.sessionId)
    else this.db.exec('DELETE FROM history')
  }
  private write(work: () => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      work()
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }
  private trim(protect?: number | bigint) {
    this.db
      .prepare('DELETE FROM history WHERE seq<=(SELECT seq FROM history ORDER BY seq DESC LIMIT 1 OFFSET ?)')
      .run(this.options.max ?? TOTAL_MAX)
    // FULL auto-vacuum releases the freelist at commit. Account for page padding,
    // indexes and settings, not only the character length of event JSON.
    const size = this.db.prepare(
      'SELECT (page_count-freelist_count)*page_size AS n FROM pragma_page_count,pragma_freelist_count,pragma_page_size',
    )
    const oldest = this.db.prepare('DELETE FROM history WHERE seq=(SELECT MIN(seq) FROM history) AND seq<>?')
    const limit = Math.min(this.options.maxBytes ?? COMMITTED_MAX, COMMITTED_MAX)
    while (Number(size.get()?.n) > limit) {
      // A new event that cannot fit on its own must not wipe earlier rows.
      if (!oldest.run(protect ?? 0).changes) throw Error('History storage limit reached')
    }
  }
  append(event: TimelineEvent) {
    if (this.closed) return
    try {
      const e = TimelineEvent.parse(event)
      this.write(() => {
        const inserted = this.db
          .prepare('INSERT INTO history(at,host,chat,session,event) VALUES(?,?,?,?,?)')
          .run(Date.parse(e.at), e.hostId, e.chat.hostId, e.chat.sessionId, JSON.stringify(e))
        this.db
          .prepare(
            'DELETE FROM history WHERE seq IN (SELECT seq FROM history WHERE chat=? AND session=? ORDER BY seq DESC LIMIT -1 OFFSET ?)',
          )
          .run(e.chat.hostId, e.chat.sessionId, this.options.perChat ?? CHAT_MAX)
        this.trim(inserted.lastInsertRowid)
      })
    } catch {
      // A logging failure must never cause a command that already ran to be repeated.
      this.options.log?.('Could not save an app control history entry.')
    }
  }
  handOver(chat: TimelineChat) {
    for (const use of this.options.uses?.() ?? []) {
      if (use.state !== 'allowed' || use.session.hostId !== chat.hostId || use.session.sessionId !== chat.sessionId)
        continue
      this.append({
        id: randomUUID(),
        at: new Date(this.now()).toISOString(),
        hostId: use.hostId,
        chat,
        app: use.app,
        kind: 'handover',
        result: 'handover',
        front: false,
        shot: 'withheld',
        reason: 'privacy',
        durationMs: 0,
      })
    }
  }
  page({
    hostId,
    sessionId,
    before = Number.MAX_SAFE_INTEGER,
    limit = CHAT_MAX,
  }: TimelineChat & { before?: number | undefined; limit?: number | undefined }): TimelinePage {
    const rows = this.db
      .prepare(
        `SELECT seq,event FROM history WHERE chat=? AND session=? AND seq<? AND at>?-?*COALESCE((SELECT days FROM retention WHERE retention.host=history.host),7) ORDER BY seq DESC LIMIT ?`,
      )
      .all(hostId, sessionId, before, this.now(), DAY, limit + 1)
    const more = rows.length > limit
    if (more) rows.pop()
    const events = rows.reverse().map((r) => TimelineEvent.parse(JSON.parse(String(r.event))))
    const count = Number(this.db.prepare('SELECT COUNT(*) AS n FROM history').get()?.n)
    const bytes =
      Number(this.db.prepare('PRAGMA page_count').get()?.page_count) *
      Number(this.db.prepare('PRAGMA page_size').get()?.page_size)
    return {
      events,
      count,
      bytes,
      days: this.days(events.at(-1)?.hostId ?? hostId),
      ...(more ? { before: Number(rows[0]!.seq) } : {}),
    }
  }
}
