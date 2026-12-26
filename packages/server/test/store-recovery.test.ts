import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, onTestFinished, test, vi } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { checkedDatabase } from '../src/storage/recovery.js'
import { transactions } from '../src/storage/transactions.js'

function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-recovery-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, file: join(dir, 'pitter.db') }
}

test('quarantines invalid data and never silently adopts an old DB on restart', () => {
  const { dir, file } = temp()
  writeFileSync(file, 'not a database')
  writeFileSync(join(dir, 'krill.db'), 'older')
  expect(() => openStore(dir)).toThrow(/broken-/)
  const broken = readdirSync(dir).find((name) => name.startsWith('pitter.db.broken-'))!
  expect(readFileSync(join(dir, broken), 'utf8')).toBe('not a database')
  expect(() => openStore(dir)).toThrow(/broken-/)
  expect(readdirSync(dir)).not.toContain('pitter.db')
})

test('quick_check catches a violated constraint in an otherwise readable DB', () => {
  const { dir, file } = temp()
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE t(n CHECK(n>0)); PRAGMA ignore_check_constraints=ON; INSERT INTO t VALUES(-1)')
  db.close()
  expect(() => openStore(dir)).toThrow(/CHECK constraint failed/)
  expect(readdirSync(dir)).toEqual([expect.stringMatching(/^pitter.db.broken-/)])
})

test('backs up committed WAL data before migrating, prunes only old backups and skips unchanged versions', () => {
  const { dir, file } = temp()
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE original(n); INSERT INTO original VALUES(42)')
    for (const suffix of ['1', '2', '3', 'keep']) writeFileSync(file + '.backup-v0-' + suffix, 'old')
    openStore(dir).close()
    openStore(dir).close()
    const names = readdirSync(dir)
      .filter((n) => n.includes('.backup-'))
      .sort()
    expect(names).not.toContain('pitter.db.backup-v0-1')
    expect(names).toContain('pitter.db.backup-v0-keep')
    expect(names).toHaveLength(4)
    const path = join(
      dir,
      names.find((n) => /backup-v0-\d{10,}/.test(n))!,
    )
    expect(statSync(path).mode & 0o777).toBe(0o600)
    const backup = new DatabaseSync(path, { readOnly: true })
    try {
      expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(0)
      expect(backup.prepare('SELECT * FROM original').all()).toEqual([{ n: 42 }])
      expect(backup.prepare("SELECT name FROM sqlite_schema WHERE name='hosts'").get()).toBeUndefined()
    } finally {
      backup.close()
    }
  } finally {
    db.close()
  }
})

test('rolls back before restore and preserves the write error when restore throws', () => {
  const db = new DatabaseSync(':memory:')
  const tx = transactions(db)
  let active = true
  try {
    expect(() =>
      tx.transaction(
        () => {
          throw new Error('write failed')
        },
        () => {
          active = db.isTransaction
          throw new Error('restore failed')
        },
      ),
    ).toThrow('write failed')
    expect(active).toBe(false)
    tx.transaction(() => {})
  } finally {
    db.close()
  }
})

test('keeps the original and skips migration if the backup cannot be created', () => {
  const { dir, file } = temp()
  const db = new DatabaseSync(file)
  try {
    db.exec('CREATE TABLE original(n)')
    const now = vi.spyOn(Date, 'now').mockReturnValue(12345)
    try {
      writeFileSync(file + '.backup-v0-12345.next', 'in progress')
      expect(() => openStore(dir)).toThrow(/EEXIST/)
    } finally {
      now.mockRestore()
    }
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(0)
    expect(readdirSync(dir).sort()).toEqual(['pitter.db', 'pitter.db.backup-v0-12345.next'])
  } finally {
    db.close()
  }
})

test('adopts committed legacy WAL frames and rebuilds the shared-memory index', () => {
  const { dir, file } = temp()
  const old = join(dir, 'krill.db')
  const db = new DatabaseSync(old)
  try {
    db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO settings VALUES('krill.example','42')`)
    writeFileSync(file + '-shm', 'stale')
    const store = openStore(dir)
    try {
      expect(store.getSetting('pitter.example', null)).toBe(42)
      expect(db.prepare('SELECT key FROM settings').get()?.key).toBe('krill.example')
    } finally {
      store.close()
    }
  } finally {
    db.close()
  }
})

test('keeps durable defaults and a finite busy timeout on the checked connection', () => {
  const { file } = temp()
  const db = checkedDatabase(file)
  try {
    expect(db.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(5000)
    expect(db.prepare('PRAGMA secure_delete').get()?.secure_delete).toBe(1)
    expect(db.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('delete')
    expect(db.prepare('PRAGMA synchronous').get()?.synchronous).toBe(2)
  } finally {
    db.close()
  }
})

test('keeps WAL sidecars with an unreadable database', () => {
  const { dir, file } = temp()
  for (const tail of ['', '-wal', '-shm']) writeFileSync(file + tail, 'invalid' + tail)
  expect(() => openStore(dir)).toThrow(/broken-/)
  const broken = readdirSync(dir).find((name) => /^pitter\.db\.broken-\d+$/.test(name))!
  // Even a read-only connection can rebuild the transient WAL index.
  expect(readdirSync(dir)).toContain(broken + '-shm')
  for (const tail of ['', '-wal']) expect(readFileSync(join(dir, broken + tail), 'utf8')).toBe('invalid' + tail)
})

test('rolls back an interrupted write before checking and migrating', () => {
  const { dir, file } = temp()
  const source = join(dir, 'source.db')
  const db = new DatabaseSync(source)
  try {
    db.exec(`PRAGMA cache_size=2; CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO settings VALUES('saved','42'); BEGIN IMMEDIATE; UPDATE settings SET value='99';
    CREATE TABLE spill(data); INSERT INTO spill VALUES(zeroblob(500000))`)
    copyFileSync(source, file)
    copyFileSync(source + '-journal', file + '-journal')
  } finally {
    db.close()
  }
  const store = openStore(dir)
  try {
    expect(store.getSetting('saved', null)).toBe(42)
  } finally {
    store.close()
  }
})
