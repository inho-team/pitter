import { closeSync, existsSync, openSync, readdirSync, renameSync, unlinkSync } from '../diagnostics/sync-fs.js'
import { dirname, join } from 'node:path'
import { DatabaseSync } from '../diagnostics/sync-sqlite.js'

const tails = ['-journal', '-wal', '-shm']

export class QuarantinedDatabase extends Error {
  constructor(
    readonly path: string,
    cause?: unknown,
  ) {
    super(`Pitter database quarantined: ${path}` + (cause instanceof Error ? `\n${cause.message}` : ''), { cause })
  }

  startEmpty() {
    const file = join(dirname(this.path), 'pitter.db')
    for (const tail of tails) {
      if (existsSync(file + tail)) throw new Error(`Unexpected SQLite file: ${file + tail}`)
    }
    closeSync(openSync(file, 'wx', 0o600))
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA user_version = 0')
    } finally {
      db.close()
    }
  }
}

// Quitting after the warning must not silently start empty or re-import krill.db on the next launch.
export function checkQuarantine(dir: string) {
  const broken = readdirSync(dir)
    .filter((name) => /^pitter\.db\.broken-\d+$/.test(name))
    .sort()
    .at(-1)
  if (broken) throw new QuarantinedDatabase(join(dir, broken))
}

function quarantine(file: string, cause: unknown): never {
  let stamp = Date.now()
  while (existsSync(`${file}.broken-${stamp}`)) stamp++
  const path = `${file}.broken-${stamp}`
  renameSync(file, path)
  for (const tail of tails) {
    if (existsSync(file + tail)) renameSync(file + tail, path + tail)
  }
  throw new QuarantinedDatabase(path, cause)
}

function connect(file: string, readOnly: boolean) {
  const db = new DatabaseSync(file, { readOnly })
  try {
    // Keep SQLite's DELETE/FULL defaults for durable commits and to avoid retaining erased secrets in a WAL.
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function checkedDatabase(file: string): DatabaseSync {
  // A writable connection can discard the WAL before reporting an invalid database header.
  const readOnly = tails.some((tail) => existsSync(file + tail))
  return check(file, readOnly)
}

function check(file: string, readOnly: boolean): DatabaseSync {
  let db: DatabaseSync | undefined
  let result: unknown
  try {
    db = connect(file, readOnly)
    result = db.prepare('PRAGMA quick_check').get()?.quick_check
  } catch (error) {
    db?.close()
    const code = Number((error as { errcode?: number }).errcode) & 0xff
    // SQLITE_READONLY can mean SQLite needs to roll back a hot journal before checking.
    if (readOnly && code === 8) return check(file, false)
    // Only SQLITE_CORRUPT and SQLITE_NOTADB (including extended codes) indicate damaged data.
    if (code === 11 || code === 26) quarantine(file, error)
    throw error
  }
  if (result === 'ok' && !readOnly) return db
  db.close()
  if (result !== 'ok') quarantine(file, new Error(String(result)))
  return connect(file, false)
}

export function backupDatabase(db: DatabaseSync, file: string, version: number) {
  const dir = dirname(file)
  const backups = readdirSync(dir).filter((name) => /^pitter\.db\.backup-v\d+-\d+$/.test(name))
  const timestamp = (name: string) => Number(name.split('-').at(-1))
  backups.sort((a, b) => timestamp(b) - timestamp(a))
  const stamp = Math.max(Date.now(), timestamp(backups[0] ?? '0') + 1)
  const path = `${file}.backup-v${version}-${stamp}`
  const temp = path + '.next'
  closeSync(openSync(temp, 'wx', 0o600))
  try {
    // SQLite includes committed WAL frames and produces a standalone snapshot.
    db.prepare('VACUUM INTO ?').run(temp)
    renameSync(temp, path)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
  for (const old of backups.slice(2)) unlinkSync(join(dir, old))
}
