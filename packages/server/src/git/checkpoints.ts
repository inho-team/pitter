import { randomUUID } from 'node:crypto'
import { join, sep } from 'node:path'
import { chmodSync, realpathSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { CheckpointEntry, CheckpointResult, CheckpointRequest } from '@pitter/protocol'
import { Blocked, capture, verify, digest, preview, restore, type Snapshot, type Contents } from './checkpoint-files.js'

export type Place = { hostId: string; worktree: string; root: string }
export function empty(error?: CheckpointResult['error']): CheckpointResult {
  return { entries: [], files: [], token: '', commits: 0, ...(error ? { error } : {}) }
}
function open(dir: string) {
  const path = join(dir, 'checkpoints.sqlite')
  const db = new DatabaseSync(path)
  try {
    chmodSync(path, 0o600)
    db.exec(`PRAGMA auto_vacuum=FULL;
CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY, scope TEXT, meta TEXT, manifest TEXT);
CREATE TABLE IF NOT EXISTS blobs(hash TEXT PRIMARY KEY, data BLOB);
CREATE TABLE IF NOT EXISTS links(id TEXT,hash TEXT,PRIMARY KEY(id,hash));`)
    return db
  } catch (e) {
    db.close()
    throw e
  }
}
function list(db: DatabaseSync, scope: string): CheckpointEntry[] {
  return db
    .prepare('SELECT meta FROM snapshots WHERE scope=? ORDER BY rowid DESC')
    .all(scope)
    .map((r) => JSON.parse(String(r.meta)) as CheckpointEntry)
}
function load(db: DatabaseSync, scope: string, id: string, blobs?: Contents) {
  const row = db.prepare('SELECT manifest,meta FROM snapshots WHERE scope=? AND id=?').get(scope, id)
  if (!row || digest(scope + String(row.manifest)) !== id) throw new Blocked('missing')
  const saved = JSON.parse(String(row.manifest)) as Snapshot & CheckpointEntry
  const { at, baseOid, label, sessionId, turnId } = saved
  if (JSON.stringify({ id, at, baseOid, label, sessionId, turnId }) !== row.meta) throw new Blocked('missing')
  const query = db.prepare('SELECT data FROM blobs WHERE hash=?')
  for (const f of saved.files) {
    const data = query.get(f.sha256)?.data
    if (!(data instanceof Uint8Array) || digest(data) !== f.sha256) throw new Blocked('missing')
    if (blobs && !blobs.has(f.sha256)) blobs.set(f.sha256, Buffer.from(data.buffer, data.byteOffset, data.byteLength))
  }
  return saved
}
function prune(db: DatabaseSync, scope: string, limit: number) {
  db.prepare(
    'DELETE FROM snapshots WHERE id IN (SELECT id FROM snapshots WHERE scope=? ORDER BY rowid DESC LIMIT -1 OFFSET 20)',
  ).run(scope)
  const size = db.prepare(
    'SELECT coalesce(sum(length(data)),0)+(SELECT coalesce(sum(length(cast(manifest as blob))+length(meta)),0) FROM snapshots) AS bytes FROM blobs',
  )
  for (;;) {
    db.exec(
      'DELETE FROM links WHERE id NOT IN (SELECT id FROM snapshots); DELETE FROM blobs WHERE hash NOT IN (SELECT hash FROM links)',
    )
    if (Number(size.get()?.bytes) <= limit) return
    if (Number(db.prepare('SELECT count(*) AS n FROM snapshots').get()?.n) <= 1) throw new Blocked('limit')
    db.exec('DELETE FROM snapshots WHERE rowid=(SELECT min(rowid) FROM snapshots)')
  }
}
function save(
  db: DatabaseSync,
  scope: string,
  snap: Snapshot,
  blobs: Contents,
  limit: number,
  info: Pick<CheckpointEntry, 'label' | 'sessionId' | 'turnId'>,
) {
  const at = Date.now()
  const manifest = JSON.stringify({ ...snap, nonce: randomUUID(), at, ...info })
  const id = digest(scope + manifest)
  const meta = { id, at, baseOid: snap.baseOid, ...info }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('INSERT INTO snapshots VALUES (?,?,?,?)').run(id, scope, JSON.stringify(meta), manifest)
    const add = db.prepare('INSERT OR IGNORE INTO blobs VALUES (?,?)')
    const link = db.prepare('INSERT INTO links VALUES (?,?)')
    for (const hash of new Set(snap.files.map((f) => f.sha256))) {
      add.run(hash, blobs.get(hash)!)
      link.run(id, hash)
    }
    prune(db, scope, limit)
    load(db, scope, id)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

export class Checkpoints {
  private readonly working = new Map<string, Promise<void>>()
  constructor(
    private readonly dir: string,
    private readonly limit = 500 * 1024 * 1024,
  ) {}
  async run(
    place: Place,
    q: CheckpointRequest,
    busy: () => Promise<boolean>,
    turn?: { sessionId: string; turnId: string },
  ): Promise<CheckpointResult> {
    const { root } = place
    // Wait before sending a new agent message if a restore is still in progress.
    if (turn) while (this.working.has(root)) await this.working.get(root)
    if (this.working.has(root)) return empty('busy')
    let release!: () => void
    this.working.set(
      root,
      new Promise<void>((resolve) => {
        release = resolve
      }),
    )
    try {
      const db = open(this.dir)
      try {
        return await this.perform(db, place, q, busy, turn)
      } finally {
        db.close()
      }
    } catch (e) {
      return empty(e instanceof Blocked ? e.reason : 'failed')
    } finally {
      this.working.delete(root)
      release()
    }
  }
  private async perform(
    db: DatabaseSync,
    place: Place,
    q: CheckpointRequest,
    busy: () => Promise<boolean>,
    turn?: { sessionId: string; turnId: string },
  ): Promise<CheckpointResult> {
    const { root } = place
    if ((realpathSync(this.dir) + sep).startsWith(realpathSync(root) + sep)) throw new Blocked('unsupported')
    const scope = JSON.stringify([place.hostId, place.worktree, root])
    const result = () => ({ ...empty(), entries: list(db, scope) })
    if (q.action === 'list') return result()
    if (q.action !== 'create' && (await busy())) throw new Blocked('busy')
    const { snap, blobs } = await capture(root, this.limit)
    if (q.action === 'create') {
      save(db, scope, snap, blobs, this.limit, turn ? { label: 'turn', ...turn } : { label: 'manual' })
      return result()
    }
    const id =
      q.id ??
      list(db, scope).find((e) => e.label === 'turn' && e.sessionId === q.sessionId && e.turnId === q.turnId)?.id ??
      ''
    const target = load(db, scope, id, blobs)
    const token = digest(id + JSON.stringify(snap))
    if (q.action === 'preview')
      return { ...result(), selected: id, token, ...(await preview(root, this.dir, target, snap, blobs)) }
    if (q.token !== token) throw new Blocked('changed')
    if (!(await verify(root, target, snap, blobs)).delta.length) return result()
    if (await busy()) throw new Blocked('busy')
    const latest = await capture(root, this.limit, false)
    if (digest(id + JSON.stringify(latest.snap)) !== token) throw new Blocked('changed')
    save(db, scope, snap, blobs, this.limit, { label: 'undo' })
    restore(root, target, snap, blobs)
    return result()
  }
}
