import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { expect, test, vi, onTestFinished } from 'vitest'
import { classifySqlRisk, ConnectionCreate, DbConnectionCreate, DbQuery, DbConnection } from '@pitter/protocol'
import { startFakeSshd } from '../../connections/test/fake-sshd.js'
import { ConnectionsStore } from '../src/connections/connections-store.js'
import { DbQueries, isWrite } from '../src/connections/db-queries.js'
import { mountDbRoutes } from '../src/connections/db-routes.js'
import { SshOpener } from '../src/connections/ssh-opener.js'
import { postgresOptions } from '../src/connections/postgres.js'

const calls: string[] = []
let hang = false
vi.mock('pg', () => ({
  Query: class extends EventEmitter {
    constructor(readonly config: { name: string; text: string }) {
      super()
    }
  },
  Client: class extends EventEmitter {
    async connect() {
      calls.push('connect')
    }
    async end() {
      calls.push('end')
    }
    async query(q: string | (EventEmitter & { config: { name: string; text: string } })) {
      if (typeof q === 'string') {
        calls.push(q)
        return
      }
      calls.push(q.config.name + ':' + q.config.text)
      if (hang) return
      for (let i = 0; i < 207; i++) q.emit('row', [String(i)])
      q.emit('end', { fields: [{ name: 'n' }], rowCount: 207 })
    }
  },
}))
function records<T>() {
  const items = new Map<string, T>()
  return {
    list: () => [...items.values()],
    save: (id: string, v: T) => items.set(id, v),
    delete: (id: string) => items.delete(id),
  }
}
function setup() {
  calls.length = 0
  hang = false
  type Tables = ConstructorParameters<typeof ConnectionsStore>[0]
  const tables: Tables = { connections: records(), connectionSecrets: records(), connectionHostKeys: records() }
  const box = {
    seal: async (s: string) => Buffer.from(s.split('').reverse().join('')),
    open: async (b: Buffer) => b.toString().split('').reverse().join(''),
  }
  const store = new ConnectionsStore(tables, box)
  const opener = new SshOpener({ store, log: () => {} })
  const jobs = new DbQueries(store, opener.links)
  const app = new Hono()
  let unlocked = true
  mountDbRoutes(app, store, opener, { unlocked: () => unlocked, deviceOf: () => 'phone' }, jobs)
  const call = (path: string, data?: unknown, method = 'POST') =>
    app.request('/api/v1/db-connections' + path, data === undefined ? {} : { method, body: JSON.stringify(data) })
  return {
    jobs,
    store,
    opener,
    call,
    lock: () => {
      unlocked = false
    },
    tables,
    box,
  }
}
const input = DbConnectionCreate.parse({
  kind: 'db',
  name: 'Fixture',
  engine: 'postgres',
  user: 'reader',
  database: 'demo',
  host: 'db.example.test',
  secrets: { password: 'synthetic', privateKey: 'fixture', passphrase: 'sample' },
})
const query = (sql = 'SELECT 1') => DbQuery.parse({ id: randomUUID(), revision: 1, sql })
const signal = new AbortController().signal

test.each([
  ['28P01', 'auth_failed'],
  ['ETIMEDOUT', 'timeout'],
  ['57014', 'timeout'],
  ['CERT_HAS_EXPIRED', 'tls_error'],
  ['42601', 'syntax_error'],
  ['25006', 'read_only_violation'],
  ['ECONNREFUSED', 'connection_refused'],
  ['unknown-driver-code', 'bad_request'],
])('returns only a safe category and fixed message for %s', async (code, expected) => {
  const { call, jobs, store } = setup()
  const db = await store.saveDatabase(input)
  const sql = "SELECT 'private fixture'"
  const error = Object.assign(new Error(sql + ' password=synthetic'), { code, detail: sql })
  vi.spyOn(jobs, 'run').mockRejectedValueOnce(error)
  const response = await call('/' + db.id + '/query', query(sql))
  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({ code: expected, message: 'Check the database connection and SQL statement.' })
})

test('reports a blocked write without treating a stale revision as a write', async () => {
  const { call, store } = setup()
  const db = await store.saveDatabase(input)
  const path = '/' + db.id + '/query'
  expect(await (await call(path, query('DELETE FROM sample'))).json()).toMatchObject({ code: 'read_only_violation' })
  expect(await (await call(path, { ...query(), revision: 2 })).json()).toMatchObject({ code: 'bad_request' })
  expect(calls).toEqual([])
})

test('masks secrets, isolates SSH, keeps keychain data across reload and enforces phone lock', async () => {
  const { call, lock, tables, box } = setup()
  const db = DbConnection.parse(await (await call('', { ...input, production: true })).json())
  expect(db.saved).toEqual({ password: true, privateKey: true, passphrase: true })
  expect(JSON.stringify(tables.connections.list())).not.toContain('synthetic')
  const again = new ConnectionsStore(tables, box)
  expect(again.list()).toEqual([])
  expect(again.database(db.id)).toEqual(db)
  expect(await again.secrets(db.id)).toEqual(input.secrets)
  expect(await (await call('', { ...input, unknown: 'synthetic' })).text()).not.toContain('synthetic')
  lock()
  expect((await call('', input)).status).toBe(403)
  expect((await call('/' + db.id + '/query', query())).status).toBe(403)
  expect(calls).toEqual([])
})

test('uses a verified TLS client and a bounded prepared statement in a read only transaction', async () => {
  const { jobs, store } = setup()
  const db = await store.saveDatabase(input)
  expect(postgresOptions({ ...db, ssl: 'disable' }, {}).ssl).toBe(false)
  expect(() => postgresOptions({ ...db, ssl: 'unknown' } as unknown as DbConnection, {})).toThrow(/TLS/)
  expect(postgresOptions(db, input.secrets!)).toMatchObject({
    statement_timeout: 15000,
    ssl: { rejectUnauthorized: true, key: 'fixture', passphrase: 'sample' },
  })
  for (const sql of [
    'SELECT 1; SELECT 2',
    'DELETE FROM t',
    'COPY t TO STDOUT',
    'CALL f()',
    'DROP TABLE t',
    'BEGIN',
    'SET transaction_read_only=off',
  ]) {
    await expect(jobs.run(db, query(sql), signal)).rejects.toThrow()
  }
  expect(calls).toEqual([])
  const result = await jobs.run(db, query(), signal)
  expect(calls).toEqual(['connect', 'BEGIN READ ONLY', 'pitter:SELECT 1', 'ROLLBACK', 'end'])
  expect(result.rows).toHaveLength(200)
  expect(result.truncated).toBe(7)
})

test('classifies a single statement without treating comments, literals or subqueries as filters', () => {
  for (const sql of [
    '  -- note\n DROP /* nested /* text */ */ TABLE t',
    'drop database d',
    'DROP SCHEMA s',
    'TrUnCaTe t',
  ])
    expect(classifySqlRisk(sql).level).toBe('high')
  for (const sql of ['MERGE INTO t', 'ALTER TABLE t', 'DROP INDEX i', 'DELETE FROM t WHERE active'])
    expect(classifySqlRisk(sql)).toEqual({ level: 'moderate', missingWhere: false })
  for (const sql of ['INSERT INTO t VALUES (1)', 'CREATE TABLE t (id int)', 'DROP TABLESPACE t', 'TRUNCATED'])
    expect(classifySqlRisk(sql).level).toBe('low')
  for (const sql of [
    "UPDATE t SET x='WHERE'",
    'delete from t -- WHERE id=1',
    'UPDATE t SET x=(SELECT x FROM s WHERE id=1)',
    'UPDATE t SET x=$tag$where$tag$',
    'DELETE FROM "where"',
    'UPDATE t SET x=1 /* where */',
  ])
    expect(classifySqlRisk(sql)).toEqual({ level: 'moderate', missingWhere: true })
  expect(classifySqlRisk('UPDATE t SET x=1 wHeRe id=2').missingWhere).toBe(false)
})

test('only confirmed writes on the current non-production revision can commit', async () => {
  const { jobs, store } = setup()
  const db = await store.saveDatabase({ ...input, readOnly: false })
  const q = query('DELETE FROM sample')
  expect(() => isWrite(db, q)).toThrow()
  const approved = { ...q, confirmed: true }
  expect(() => isWrite({ ...db, production: true }, approved)).toThrow()
  expect(() => isWrite({ ...db, revision: 2 }, approved)).toThrow()
  for (const sql of [
    'DROP TABLE sample',
    'TRUNCATE sample',
    'UPDATE sample SET x=1',
    'INSERT INTO sample VALUES (1)',
  ]) {
    const write = { ...approved, sql }
    expect(() => isWrite({ ...db, readOnly: true }, write)).toThrow()
    expect(() => isWrite({ ...db, production: true }, write)).toThrow()
    expect(() => isWrite(db, { ...write, confirmed: false })).toThrow()
  }
  expect((await jobs.run(db, approved, signal)).risk).toEqual({ level: 'moderate', missingWhere: true })
  expect(calls).toContain('BEGIN READ WRITE')
  expect(calls).toContain('COMMIT')
})

test('cancel closes the active client without commit', async () => {
  const { jobs, store } = setup()
  const db = await store.saveDatabase(input)
  const q = query()
  hang = true
  const result = jobs.run(db, q, signal)
  await vi.waitFor(() => expect(calls).toContain('pitter:SELECT 1'))
  jobs.cancel(q.id, db.id)
  await expect(result).rejects.toThrow()
  expect(calls.at(-1)).toBe('end')
})

test('borrows a fake SSH link, passes its duplex to pg and releases on disconnect', async () => {
  const { opener, store } = setup()
  const sshd = await startFakeSshd({ password: 'synthetic', tunnel: (s) => s.on('error', () => {}) })
  onTestFinished(() => sshd.stop())
  const ssh = await store.create(
    ConnectionCreate.parse({
      kind: 'ssh',
      name: 'Fake',
      host: '127.0.0.1',
      port: sshd.port,
      user: 'tester',
      auth: 'password',
      secrets: { password: 'synthetic' },
    }),
  )
  store.trustHostKey(ssh.id, sshd.hostKey)
  const db = await store.saveDatabase({ ...input, via: ssh.id })
  expect(() => store.remove(ssh.id)).toThrow()
  const give = vi.spyOn(opener.links, 'give')
  const jobs = new DbQueries(store, opener.links, async (c, s, t) => {
    expect(postgresOptions(c, s, t).stream?.()).toBe(t)
    calls.push('tunnel')
    return new Promise(() => {})
  })
  const result = jobs.run(db, query(), signal)
  await vi.waitFor(() => expect(calls).toContain('tunnel'), { timeout: 4000 })
  expect(sshd.events).toContain('tunnel db.example.test:5432')
  sshd.drop()
  await expect(result).rejects.toThrow()
  expect(give).toHaveBeenCalledTimes(1)
})

test('rejects plaintext fallback, retains omitted secrets, clears nulls and deletes sealed records', async () => {
  const { store, tables, call } = setup()
  await expect(new ConnectionsStore(tables, undefined).saveDatabase(input)).rejects.toMatchObject({
    code: 'no_keychain',
  })
  expect(tables.connections.list()).toEqual([])
  const db = await store.saveDatabase(input)
  const path = '/' + db.id
  const changed = await call(path, { ...input, name: 'Edited', secrets: { password: null } }, 'PATCH')
  const edited = DbConnection.parse(await changed.json())
  expect(edited).toMatchObject({
    revision: 2,
    name: 'Edited',
    saved: { password: false, privateKey: true, passphrase: true },
  })
  expect(await (await call('')).json()).toEqual([edited])
  expect((await call(path + '/query', query())).status).toBe(400)
  expect((await call(path, {}, 'DELETE')).status).toBe(200)
  expect(tables.connections.list()).toEqual([])
  expect(tables.connectionSecrets.list()).toEqual([])
})

test('a locked phone cannot reach a read-only database through a production jump host', async () => {
  const { store, call, lock } = setup()
  const via = await store.create(
    ConnectionCreate.parse({
      kind: 'ssh',
      auth: 'agent',
      production: true,
      name: 'Jump',
      host: 'jump.example.test',
      user: 'tester',
    }),
  )
  const db = await store.saveDatabase({ ...input, via: via.id })
  lock()
  expect((await call('/' + db.id + '/query', query())).status).toBe(403)
  expect(calls).toEqual([])
})
