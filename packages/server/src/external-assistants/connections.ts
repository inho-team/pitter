import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync } from '../diagnostics/sync-fs.js'
import { DatabaseSync } from '../diagnostics/sync-sqlite.js'
import {
  ASSISTANT_CREDENTIAL,
  AssistantConnection,
  type AssistantConnectionAdded,
  type AssistantConnectionInput,
} from '@pitter/protocol'

export const secretHash = (secret: string) => createHash('sha256').update(secret).digest('hex')
export const newSecret = (kind: 'key' | 'access' | 'refresh') =>
  `pitter_${kind}_${randomBytes(32).toString('base64url')}`

const COLUMNS = 'id, service, name, host AS hostId, worktree AS worktreeId, created AS createdAt, used AS lastUsedAt'

/**
 * Assistants connected in Settings, and the hashes of what they sign in with. Kept in a private file of its own,
 * which first appears when someone connects an assistant.
 */
export class AssistantConnections {
  private opened: DatabaseSync | undefined
  private closed = false

  constructor(private readonly file: string) {}

  /** The open file, or undefined while nothing was ever connected. */
  get db(): DatabaseSync | undefined {
    return this.opened ?? (!this.closed && existsSync(this.file) ? this.open() : undefined)
  }

  private open(): DatabaseSync {
    const db = new DatabaseSync(this.file)
    try {
      chmodSync(this.file, 0o600)
      db.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS assistant_connections(
          id TEXT PRIMARY KEY, service TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL,
          worktree TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER, key_hash TEXT UNIQUE
        );
        CREATE TABLE IF NOT EXISTS oauth_clients(
          id TEXT PRIMARY KEY, redirects TEXT NOT NULL, created INTEGER NOT NULL, approved INTEGER
        );
        CREATE TABLE IF NOT EXISTS oauth_grants(
          id TEXT PRIMARY KEY, connection TEXT NOT NULL REFERENCES assistant_connections(id) ON DELETE CASCADE,
          client TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE, resource TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS oauth_tokens(
          hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
          kind TEXT NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS assistant_requests(
          connection TEXT NOT NULL, task TEXT NOT NULL, title TEXT NOT NULL, PRIMARY KEY(connection, task)
        );
      `)
    } catch (e) {
      db.close()
      throw e
    }
    return (this.opened = db)
  }

  list(): AssistantConnection[] {
    const rows = this.db?.prepare(`SELECT ${COLUMNS} FROM assistant_connections ORDER BY created, rowid`).all() ?? []
    return rows.map((row) => AssistantConnection.parse(row))
  }

  get(id: string): AssistantConnection | undefined {
    const row = this.db?.prepare(`SELECT ${COLUMNS} FROM assistant_connections WHERE id = ?`).get(id)
    return row && AssistantConnection.parse(row)
  }

  add(input: AssistantConnectionInput): AssistantConnectionAdded {
    const { service, name, hostId, worktreeId } = input
    const id = `${service}-${randomBytes(8).toString('hex')}`
    const key = ASSISTANT_CREDENTIAL[service] === 'key' ? newSecret('key') : undefined
    const db = this.db ?? this.open()
    db.prepare(
      'INSERT INTO assistant_connections(id, service, name, host, worktree, created, key_hash) VALUES(?,?,?,?,?,?,?)',
    ).run(id, service, name, hostId, worktreeId, Date.now(), key ? secretHash(key) : null)
    return { connection: this.get(id)!, ...(key ? { key } : {}) }
  }

  /** The connection this key belongs to. The key is 256 random bits, so looking up its hash gives nothing away. */
  byKey(key: string): AssistantConnection | undefined {
    const row = this.db?.prepare(`SELECT ${COLUMNS} FROM assistant_connections WHERE key_hash = ?`).get(secretHash(key))
    return row && AssistantConnection.parse(row)
  }

  touch(id: string): void {
    this.db?.prepare('UPDATE assistant_connections SET used = ? WHERE id = ?').run(Date.now(), id)
  }

  /** Forgets the connection and everything it could sign in with. */
  remove(id: string): boolean {
    this.db?.prepare('DELETE FROM assistant_requests WHERE connection = ?').run(id)
    return this.db?.prepare('DELETE FROM assistant_connections WHERE id = ?').run(id).changes === 1
  }

  /** Task titles, which the shared task history does not keep. A repeated request keeps the first title. */
  titles(connection: string) {
    const db = this.db!
    return {
      keep: (task: string, title: string) =>
        void db.prepare('INSERT OR IGNORE INTO assistant_requests VALUES(?,?,?)').run(connection, task, title),
      of: (task: string) =>
        db.prepare('SELECT title FROM assistant_requests WHERE connection = ? AND task = ?').get(connection, task)
          ?.title as string | undefined,
      /** Newest first. */
      recent: (limit: number) =>
        db
          .prepare('SELECT task FROM assistant_requests WHERE connection = ? ORDER BY rowid DESC LIMIT ?')
          .all(connection, limit)
          .map((row) => String(row.task)),
    }
  }

  close(): void {
    this.closed = true
    this.opened?.close()
    this.opened = undefined
  }
}
