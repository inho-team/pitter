import { emptyChannels } from '@pitter/protocol'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { channelKey } from '../src/storage/replica-channels.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-channel-'))
  openStore(dir).close()
  const db = new DatabaseSync(join(dir, 'pitter.db'))
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  db.exec(
    'DROP TABLE ticket_events; DROP TABLE IF EXISTS computer_app_policies; DROP TABLE IF EXISTS channel_messages; DROP TABLE IF EXISTS replica_deletions; PRAGMA user_version=11',
  )
  return { db, dir }
}
const message = (at: number) => ({
  id: String(at),
  at,
  roomId: 'room',
  threadId: 'thread',
  text: 'x'.repeat(1024),
  name: '',
  author: null,
  targets: [],
  sessionId: 'local',
})
test.each([channelKey, 'krill.channels.v1'])('splits %s once and only writes changed messages', (key) => {
  const { db, dir } = fixture()
  const snapshot = { ...emptyChannels(), revision: 3, messages: Array.from({ length: 1000 }, (_, i) => message(i)) }
  db.prepare('INSERT INTO settings VALUES(?,?)').run(key, JSON.stringify(snapshot))
  const store = openStore(dir)
  try {
    const file = readdirSync(dir).find((f) => f.startsWith('pitter.db.backup-v11-'))!
    const backup = new DatabaseSync(join(dir, file), { readOnly: true })
    try {
      expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(11)
      expect(backup.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value).toBe(JSON.stringify(snapshot))
    } finally {
      backup.close()
    }
    expect(store.getSetting(channelKey, null)).toEqual(snapshot)
    expect(store.channelContext(message(998))).toEqual(snapshot.messages.slice(958, 998))
    expect(Number(db.prepare('SELECT length(value) AS n FROM settings WHERE key=?').get(channelKey)?.n)).toBeLessThan(
      200,
    )
    db.exec(
      `CREATE TRIGGER no_rewrite BEFORE UPDATE ON channel_messages WHEN OLD.id != '9' BEGIN SELECT RAISE(ABORT,'unexpected write'); END`,
    )
    snapshot.messages[9]!.text = 'edited'
    snapshot.messages.push(message(1000))
    store.setSetting(channelKey, snapshot)
    db.exec(
      `CREATE TRIGGER no_old_inserts BEFORE INSERT ON channel_messages WHEN NEW.id != '1001' BEGIN SELECT RAISE(ABORT,'history resubmitted'); END`,
    )
    snapshot.messages.push(message(1001))
    store.saveChannels(snapshot, 1001)
    const plan = (sql: string) =>
      db
        .prepare('EXPLAIN QUERY PLAN ' + sql)
        .all()
        .map((r) => r.detail)
        .join(' ')
    expect(
      plan(
        "SELECT value FROM channel_messages WHERE room_id='room' AND thread_id='thread' AND (at,id) < (99,'99') ORDER BY at DESC,id DESC LIMIT 10",
      ),
    ).toContain('channel_thread')
    expect(plan('SELECT MAX(number) FROM tickets')).toContain('tickets_number')
    expect(plan('SELECT value FROM tickets ORDER BY created_at,rowid')).toContain('tickets_created')
  } finally {
    store.close()
  }
  const again = openStore(dir)
  try {
    expect(again.getSetting(channelKey, null)).toEqual(snapshot)
  } finally {
    again.close()
  }
})
test('duplicate message ids roll back the entire upgrade and allow retry', () => {
  const { dir, db } = fixture()
  const snapshot = { ...emptyChannels(), messages: [message(1), message(1)] }
  db.prepare('INSERT INTO settings VALUES(?,?)').run(channelKey, JSON.stringify(snapshot))
  expect(() => openStore(dir)).toThrow(/UNIQUE/)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(11)
  expect(db.prepare('SELECT value FROM settings WHERE key=?').get(channelKey)?.value).toBe(JSON.stringify(snapshot))
  snapshot.messages.pop()
  db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(snapshot), channelKey)
  const store = openStore(dir)
  try {
    expect(store.getSetting(channelKey, null)).toEqual(snapshot)
  } finally {
    store.close()
  }
})

test('compacted deletions still suppress stale copies and retain concurrent changes after restart', () => {
  const { dir, db } = fixture()
  const a = openStore(dir)
  a.replica.enable()
  const key = 'abcdefgh:1'
  a.replica.publish('chunks', key, { text: 'old' })
  const stale = a.replica.page(0)
  a.replica.publish('chunks', key)
  const deleted = a.replica.page(0)
  a.replica.compact(stale.cursor)
  expect(db.prepare('SELECT count(*) AS n FROM replica_state').get()?.n).toBe(1)
  a.replica.compact(deleted.cursor)
  expect(db.prepare('SELECT count(*) AS n FROM replica_state').get()?.n).toBe(0)
  a.close()
  const b = openStore(dir)
  try {
    b.replica.apply(stale.items)
    expect(b.replica.page(0)).toEqual(deleted)
    expect(b.replica.documents('chunks')).toEqual(deleted.items)
    expect(() => b.replica.publish('chunks', key, { text: 'reused' })).toThrow('Cannot reuse')
    const other = '00000000-0000-4000-8000-000000000001'
    b.replica.apply([
      {
        kind: 'chunks',
        id: key,
        clock: { [other]: 1 },
        deleted: false,
        fields: { text: [{ author: other, n: 1, value: 'offline' }] },
      },
    ])
    b.replica.compact(b.replica.page(0).cursor)
    expect(b.replica.read('chunks', key)).toMatchObject({ deleted: true, fields: { text: [{ value: 'offline' }] } })
    expect(db.prepare('SELECT count(*) AS n FROM replica_state').get()?.n).toBe(1)
  } finally {
    b.close()
  }
})

test('two peers order same-time messages consistently and preserve local context order before enabling sync', () => {
  const { dir } = fixture()
  const { dir: other } = fixture()
  const a = openStore(dir),
    b = openStore(other)
  try {
    const first = { ...message(4), id: 'a' },
      second = { ...message(4), id: 'b' }
    a.setSetting(channelKey, { ...emptyChannels(), messages: [second, first] })
    expect(a.channelContext(first)).toEqual([second])
    b.setSetting(channelKey, { ...emptyChannels(), messages: [first, second] })
    a.replica.enable()
    b.replica.enable()
    b.replica.apply(a.replica.page(0).items)
    a.replica.apply(b.replica.page(0).items)
    for (const store of [a, b]) {
      expect(store.getSetting(channelKey, emptyChannels()).messages.map((m) => m.id)).toEqual(['a', 'b'])
      expect(store.channelContext(second).map((m) => m.id)).toEqual(['a'])
    }
  } finally {
    a.close()
    b.close()
  }
})

test('adding local app rules keeps version 12 messages, deletion clocks and the pre-upgrade backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-policy-upgrade-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const snapshot = { ...emptyChannels(), revision: 7, messages: [message(42)] }
  const initial = openStore(dir)
  try {
    initial.setSetting(channelKey, snapshot)
  } finally {
    initial.close()
  }
  const db = new DatabaseSync(join(dir, 'pitter.db'))
  onTestFinished(() => db.close())
  db.exec('DROP TABLE ticket_events; DROP TABLE IF EXISTS computer_app_policies; PRAGMA user_version=12')
  db.prepare('INSERT INTO replica_deletions(seq,kind,id,clock) VALUES(?,?,?,?)').run(7, 'tickets', 'gone', '{"r":1}')
  const rule = { hostId: 'local', rules: [{ appId: 'example.editor', mode: 'read' as const }] }
  const upgraded = openStore(dir)
  try {
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(14)
    expect(upgraded.computerPolicies.list()).toEqual([])
    upgraded.computerPolicies.save('local', rule, 1)
  } finally {
    upgraded.close()
  }
  const reopened = openStore(dir)
  try {
    expect(reopened.getSetting(channelKey, null)).toEqual(snapshot)
    expect(reopened.computerPolicies.list()).toEqual([rule])
    expect(db.prepare('SELECT clock FROM replica_deletions WHERE seq=7').get()?.clock).toBe('{"r":1}')
  } finally {
    reopened.close()
  }
  const backups = readdirSync(dir).filter((file) => file.startsWith('pitter.db.backup-v12-'))
  expect(backups).toHaveLength(1)
  const backup = new DatabaseSync(join(dir, backups[0]!), { readOnly: true })
  try {
    expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(12)
    expect(backup.prepare('SELECT value FROM channel_messages').get()?.value).toBe(JSON.stringify(message(42)))
    expect(backup.prepare("SELECT name FROM sqlite_master WHERE name='computer_app_policies'").get()).toBeUndefined()
  } finally {
    backup.close()
  }
})

test('replacing a local snapshot preserves its exact order and leaves no omitted messages after restart', () => {
  const { dir } = fixture()
  const first = openStore(dir)
  const snapshot = { ...emptyChannels(), messages: [message(3), message(1), message(2)] }
  try {
    first.setSetting(channelKey, { ...emptyChannels(), messages: [message(1), message(2), message(3), message(4)] })
    first.setSetting(channelKey, snapshot)
    expect(() => first.setSetting(channelKey, { ...snapshot, messages: [message(1), message(1)] })).toThrow('Duplicate')
    expect(first.channelContext(message(2))).toEqual([message(3), message(1)])
  } finally {
    first.close()
  }
  const next = openStore(dir)
  try {
    expect(next.getSetting(channelKey, null)).toEqual(snapshot)
    next.setSetting(channelKey, emptyChannels())
    expect(next.getSetting(channelKey, null)).toEqual(emptyChannels())
  } finally {
    next.close()
  }
})
