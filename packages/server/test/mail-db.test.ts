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

test('rebuilds a cache damaged after the account index was created', () => {
  const file = legacyCache()
  new MailDb(file).close()
  const inspect = new DatabaseSync(file)
  const page = Number(
    inspect.prepare("SELECT rootpage FROM sqlite_schema WHERE name='messages_account_at'").get()!.rootpage,
  )
  const size = Number(inspect.prepare('PRAGMA page_size').get()!.page_size)
  inspect.close()
  const bytes = readFileSync(file)
  expect(page).toBeGreaterThan(1)
  bytes[(page - 1) * size] = 0
  writeFileSync(file, bytes)
  const recovered = new MailDb(file)
  onTestFinished(() => recovered.close())
  expect(recovered.page(2, 'a')).toEqual([])
  recovered.useValidity('a', '2')
})
