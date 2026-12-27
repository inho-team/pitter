import { expect, test } from 'vitest'
import { DbConnectionCreate, DbConnection, DbQuery } from '../src/index.js'
test('defaults to verified, read-only Postgres and never accepts credentials in a public view', () => {
  const input = {
    kind: 'db',
    engine: 'postgres',
    name: 'Fixture',
    host: 'db.example.test',
    database: 'demo',
    user: 'reader',
  }
  const c = DbConnectionCreate.parse(input)
  expect(c).toMatchObject({ readOnly: true, ssl: 'verify', port: 5432 })
  expect(DbConnectionCreate.safeParse({ ...input, production: true, readOnly: false }).success).toBe(false)
  const view = {
    ...c,
    id: 'a',
    revision: 0,
    createdAt: 0,
    saved: { password: true, privateKey: false, passphrase: false },
  }
  expect(DbConnection.parse(view)).toEqual(view)
  expect(DbConnection.safeParse({ ...view, secrets: { password: 'fixture' } }).success).toBe(false)
  expect(DbQuery.safeParse({ id: crypto.randomUUID(), revision: 1, sql: 'x'.repeat(70000) }).success).toBe(false)
})
