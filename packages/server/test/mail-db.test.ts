import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, onTestFinished, test, vi } from 'vitest'
import { MailDb } from '../src/mail/mail-db.js'

function legacyCache() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-mail-db-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'mail.db')
  const initial = new MailDb(file)
  try {
    for (const account of ['a', 'b']) {
      initial.useValidity(account, '1')
      initial.put(
        account,
        [1, 2, 3].map((uid) => ({
          uid,
          at: 10,
          subject: 'test',
          unread: false,
          attachments: false,
          from: { name: 'Test', address: 'a@example.invalid' },
        })),
      )
    }
  } finally {
    initial.close()
  }
  const legacy = new DatabaseSync(file)
  try {
    legacy.exec('DROP INDEX IF EXISTS messages_account_at; VACUUM')
  } finally {
    legacy.close()
  }
  return file
}

test('indexes existing mail in place and keeps account and global page boundaries', () => {
  const file = legacyCache()
  const prepare = vi.spyOn(DatabaseSync.prototype, 'prepare')
  try {
    const db = new MailDb(file)
    try {
      const first = db.page(2, 'a')
      expect(first.map((r) => r.uid)).toEqual([3, 2])
      expect(db.page(2, 'a', first[1]).map((r) => r.uid)).toEqual([1])
      expect(db.page(3, undefined, db.page(3)[2]).map((r) => r.accountId)).toEqual(['a', 'a', 'a'])
      const query = prepare.mock.calls.find(([sql]) => sql.includes('SELECT m.*'))![0]
      const inspect = new DatabaseSync(file)
      try {
        const plan = inspect.prepare('EXPLAIN QUERY PLAN ' + query).all('a', 100, '', 0, 2)
        expect(plan.map((row) => row.detail).join(' ')).toContain('messages_account_at')
      } finally {
        inspect.close()
      }
    } finally {
      db.close()
    }
  } finally {
    prepare.mockRestore()
  }
})

test.each(['busy', 'full'])('keeps cached rows if the index migration fails (%s)', (reason) => {
  const file = legacyCache()
  const writer = new DatabaseSync(file)
  const exec = DatabaseSync.prototype.exec
  const spy = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
    if (reason === 'full' && sql.includes('CREATE INDEX IF NOT EXISTS messages_account_at')) {
      const pages = this.prepare('PRAGMA page_count').get()!.page_count
      exec.call(this, 'PRAGMA max_page_count = ' + pages)
    }
    exec.call(this, sql)
  })
  try {
    if (reason === 'busy') writer.exec('BEGIN IMMEDIATE')
    expect(() => new MailDb(file)).toThrowError(expect.objectContaining({ errcode: reason === 'busy' ? 5 : 13 }))
  } finally {
    spy.mockRestore()
    writer.close()
  }
  const reopened = new MailDb(file)
  onTestFinished(() => reopened.close())
  expect(reopened.page(10).map((r) => r.accountId + r.uid)).toEqual(['b3', 'b2', 'b1', 'a3', 'a2', 'a1'])
})

function damagedCache(name: string) {
  const file = legacyCache()
  new MailDb(file).close()
  const inspect = new DatabaseSync(file)
  const page = Number(inspect.prepare('SELECT rootpage FROM sqlite_schema WHERE name=?').get(name)!.rootpage)
  const size = Number(inspect.prepare('PRAGMA page_size').get()!.page_size)
  inspect.close()
  const bytes = readFileSync(file)
  expect(page).toBeGreaterThan(1)
  bytes[(page - 1) * size] = 0
  writeFileSync(file, bytes)
  return file
}

test('rebuilds a cache damaged after the account index was created', () => {
  const file = damagedCache('messages_account_at')
  const recovered = new MailDb(file)
  onTestFinished(() => recovered.close())
  expect(recovered.page(2, 'a')).toEqual([])
  recovered.useValidity('a', '2')
})

test('reopens a large indexed cache without an integrity scan', () => {
  const file = legacyCache()
  new MailDb(file).close()
  const seed = new DatabaseSync(file)
  try {
    seed.exec(`WITH RECURSIVE ids(n) AS (VALUES(4) UNION ALL SELECT n+1 FROM ids WHERE n < 50000)
      INSERT INTO messages SELECT 'a', n, n, 'Test', 'a@example.invalid', hex(zeroblob(128)), 0, 0 FROM ids`)
  } finally {
    seed.close()
  }
  const prepare = vi.spyOn(DatabaseSync.prototype, 'prepare')
  const exec = vi.spyOn(DatabaseSync.prototype, 'exec')
  try {
    const db = new MailDb(file)
    try {
      expect(db.page(1, 'a')[0]?.uid).toBe(50000)
    } finally {
      db.close()
    }
    const scans = [...prepare.mock.calls, ...exec.mock.calls].filter(([sql]) =>
      /quick_check|integrity_check/i.test(sql),
    )
    expect(scans).toEqual([])
  } finally {
    exec.mockRestore()
    prepare.mockRestore()
  }
})

test('recovers when startup pruning first touches a corrupt message table', () => {
  const db = new MailDb(damagedCache('messages'))
  onTestFinished(() => db.close())
  db.prune(11, ['a'])
  expect(db.page(1)).toEqual([])
  db.useValidity('a', '2')
  db.synced('a', 42)
  expect(db.syncedAt('a')).toBe(42)
})

test('keeps mail after a transient page read failure', () => {
  const db = new MailDb(legacyCache())
  onTestFinished(() => db.close())
  const prepare = vi.spyOn(DatabaseSync.prototype, 'prepare')
  const busy = Object.assign(new Error('busy'), { errcode: 5 })
  try {
    prepare.mockImplementationOnce(() => {
      throw busy
    })
    expect(() => db.page(1)).toThrow(busy)
  } finally {
    prepare.mockRestore()
  }
  expect(db.page(10)).toHaveLength(6)
})

test('interrupts a partial sync so it can restart with a fresh box after corruption', () => {
  const db = new MailDb(damagedCache('messages'))
  onTestFinished(() => db.close())
  expect(() => db.match('a', [1], new Set())).toThrowError(expect.objectContaining({ errcode: 11 }))
  db.useValidity('a', '2')
  expect(db.match('a', [1], new Set()).missing).toEqual([1])
  expect(db.page(10)).toEqual([])
})
