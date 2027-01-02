import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import type { ClientConfig } from 'pg'
import { expect, test, vi, onTestFinished } from 'vitest'
import { ConnectionCreate, DbConnectionCreate, DbQuery, DbConnection } from '@pitter/protocol'
import { startFakeSshd } from '../../connections/test/fake-sshd.js'
import { ConnectionsStore } from '../src/connections/connections-store.js'
import { DbQueries, isWrite } from '../src/connections/db-queries.js'
import { mountDbRoutes } from '../src/connections/db-routes.js'
import { SshOpener } from '../src/connections/ssh-opener.js'
import { postgresOptions } from '../src/connections/postgres.js'

const calls: string[] = []
const catalogCalls: { sql: string; params: unknown[] }[] = []
const catalogResponses: unknown[] = []
const clientOptions: ClientConfig[] = []
let hang = false
let hangCatalog = false
vi.mock('pg', () => ({
  Query: class extends EventEmitter {
    constructor(readonly config: { name: string; text: string }) {
      super()
    }
  },
  Client: class extends EventEmitter {
    constructor(config: ClientConfig) {
      super()
      clientOptions.push(config)
    }
    async connect() {
      calls.push('connect')
    }
    async end() {
      calls.push('end')
    }
    async query(q: string | (EventEmitter & { config: { name: string; text: string } }), params?: unknown[]) {
      if (typeof q === 'string') {
        if (params) {
          calls.push('catalog')
          catalogCalls.push({ sql: q, params })
          if (hangCatalog) return new Promise(() => {})
          const value = catalogResponses.shift()
          if (value instanceof Error) throw value
          return { rows: value === undefined ? [] : [{ value: JSON.stringify(value) }] }
        }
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
  catalogCalls.length = 0
  catalogResponses.length = 0
  clientOptions.length = 0
  hang = false
  hangCatalog = false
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
  expect((await call('/' + db.id + '/schemas')).status).toBe(403)
  expect(calls).toEqual([])
})

const table = {
  schema: 'public',
  name: 'orders',
  kind: 'table',
  oid: '30000',
  comment: 'Order history',
  arguments: null,
}

test('catalog reads use fixed bound statements with short read-only transactions and 100-item pages', async () => {
  const { store, call } = setup()
  const db = await store.saveDatabase({ ...input, production: true })
  const path = '/' + db.id
  const schemas = Array.from({ length: 101 }, (_, i) => `schema${i}`)
  const objects = Array.from({ length: 101 }, (_, i) => ({ ...table, oid: String(30000 + i) }))
  catalogResponses.push(schemas, objects, objects.slice(-1))
  const schemasUrl = path + '/schemas?system=true&offset=100&revision=1'
  const first = await call(schemasUrl)
  expect(first.headers.get('Cache-Control')).toBe('no-store')
  expect(await first.json()).toEqual({ schemas: schemas.slice(0, 100), more: true })
  const q = "Bob's %_ orders"
  const schema = 'custom "schema"'
  const search = new URLSearchParams({ q, schema, types: 'table,view', comments: 'true', limit: '500', offset: '100' })
  expect(await (await call(path + '/objects?' + search)).json()).toEqual({ objects: objects.slice(0, 100), more: true })
  expect(await (await call(path + '/objects?limit=1')).json()).toEqual({ objects: objects.slice(-1), more: false })
  expect(catalogCalls.map(({ params }) => params)).toEqual([
    [true, 101, 100],
    [q, schema, ['table', 'view'], true, false, 101, 100],
    ['', null, null, false, false, 2, 0],
  ])
  expect(catalogCalls[1]?.sql).not.toContain(q)
  expect(catalogCalls[1]?.sql).not.toContain(schema)
  expect(clientOptions.map((options) => options.statement_timeout)).toEqual([3000, 3000, 3000])
  const transaction = [
    'connect',
    'BEGIN READ ONLY',
    'SET LOCAL search_path TO pg_catalog, pg_temp',
    'catalog',
    'ROLLBACK',
    'end',
  ]
  expect(calls).toEqual([...transaction, ...transaction, ...transaction])
})

test('catalog detail preserves quoted names, ordered foreign keys and function overloads', async () => {
  const { store, call } = setup()
  const db = await store.saveDatabase(input)
  const path = '/' + db.id + '/objects'
  const object = { ...table, schema: 'office/east', name: 'Orders %' }
  const detail = {
    object,
    columns: [{ name: 'id', type: 'integer', nullable: false, defaultValue: '42', comment: 'Order ID', primary: true }],
    foreignKeys: [
      { name: 'customer', columns: ['first', 'second'], schema: 'other', table: 'customer', references: ['b', 'a'] },
    ],
    indexes: [{ name: 'orders_pkey', definition: 'CREATE UNIQUE INDEX orders_pkey ON public.orders (id)' }],
    estimatedRows: 42,
    ddl: 'CREATE TABLE "office/east"."Orders %"',
  }
  catalogResponses.push(detail)
  expect(await (await call(`${path}/office%2Feast/Orders%20%25?kind=table`)).json()).toEqual(detail)
  const dotted = { ...detail, object: { ...object, schema: '.', name: '..' } }
  catalogResponses.push(dotted)
  expect(await (await call(path + '?schema=.&name=..&kind=table')).json()).toEqual(dotted)
  for (const [oid, argument] of [
    ['30001', 'integer'],
    ['30002', 'text'],
  ] as const) {
    const overload = {
      object: { ...table, name: 'convert', kind: 'function', oid, arguments: argument },
      columns: [],
      foreignKeys: [],
      indexes: [],
      estimatedRows: null,
      ddl: `CREATE FUNCTION public.convert(${argument}) RETURNS text`,
    }
    catalogResponses.push(overload)
    expect(await (await call(`${path}/public/convert?kind=function&oid=${oid}`)).json()).toEqual(overload)
  }
  expect((await call(`${path}/public/convert?kind=function`)).status).toBe(404)
  expect(catalogCalls.map(({ params }) => params)).toEqual([
    ['office/east', 'Orders %', 'table', null],
    ['.', '..', 'table', null],
    ['public', 'convert', 'function', '30001'],
    ['public', 'convert', 'function', '30002'],
    ['public', 'convert', 'function', null],
  ])
})

test('the catalog shares the phone lock and rejects invalid or stale requests before contacting PostgreSQL', async () => {
  const { store, call, lock } = setup()
  const production = await store.saveDatabase({ ...input, production: true })
  const writable = await store.saveDatabase({ ...input, readOnly: false })
  const readOnly = await store.saveDatabase(input)
  lock()
  expect((await call(`/${production.id}/objects`)).status).toBe(403)
  expect((await call(`/${writable.id}/objects/public/orders?kind=table`)).status).toBe(403)
  const path = `/${readOnly.id}/objects`
  for (const search of ['revision=0', 'offset=-1', 'limit=0', 'types=procedure', 'q=%00', 'q=' + 'x'.repeat(201)])
    expect((await call(`${path}?${search}`)).status).toBe(400)
  expect((await call(`${path}/public/orders?kind=table&oid=4294967296`)).status).toBe(400)
  expect(calls).toEqual([])
  catalogResponses.push([], new Error('secret database error'))
  expect(await (await call(path)).json()).toEqual({ objects: [], more: false })
  const failed = await call(path)
  expect(failed.status).toBe(400)
  expect(await failed.text()).not.toContain('secret database error')
})

test('editing a connection stops an active catalog read and releases its client', async () => {
  const { store, call } = setup()
  const db = await store.saveDatabase(input)
  hangCatalog = true
  const path = `/${db.id}/schemas?revision=1`
  const old = call(path)
  await vi.waitFor(() => expect(calls).toContain('catalog'))
  await store.saveDatabase({ ...input, name: 'Renamed' }, db.id)
  expect((await old).status).toBe(400)
  expect(calls.at(-1)).toBe('end')
  expect((await call(path)).status).toBe(400)
  expect(catalogCalls).toHaveLength(1)
})

test('catalog concurrency cannot consume user query slots or interfere with query cancellation', async () => {
  const { store, jobs } = setup()
  const db = await store.saveDatabase(input)
  const metadata = new AbortController()
  const user = new AbortController()
  onTestFinished(() => {
    metadata.abort()
    user.abort()
  })
  const catalog = () => jobs.catalog(db, db.revision, metadata.signal, () => new Promise(() => {}))
  const catalogJobs = Promise.allSettled(Array.from({ length: 4 }, catalog))
  await expect(catalog()).rejects.toThrow()
  hang = true
  const queries = Array.from({ length: 8 }, () => query())
  const active = queries.map((q) => jobs.run(db, q, user.signal))
  const userJobs = Promise.allSettled(active)
  await expect(jobs.run(db, query(), user.signal)).rejects.toThrow()
  await vi.waitFor(() => expect(calls.filter((line) => line === 'pitter:SELECT 1')).toHaveLength(8))
  jobs.cancel(queries[0]!.id, db.id)
  await expect(active[0]).rejects.toThrow()
  expect(calls.filter((line) => line === 'end')).toHaveLength(1)
  hang = false
  expect((await jobs.run(db, query('SELECT 2'), user.signal)).rows).toHaveLength(200)
  metadata.abort()
  user.abort()
  expect((await catalogJobs).map((outcome) => outcome.status)).toEqual(Array(4).fill('rejected'))
  expect((await userJobs).map((outcome) => outcome.status)).toEqual(Array(8).fill('rejected'))
})
