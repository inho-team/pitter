import type { DbColumn, DbObject, DbObjectDetail } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { completeSql, type SqlCatalog } from '../src/connections/sql-completion.js'

function object(name: string, oid: number, schema = 'public', kind: DbObject['kind'] = 'table'): DbObject {
  return { schema, name, kind, oid: String(oid), comment: null, arguments: null }
}

function column(name: string, primary = false): DbColumn {
  return { name, type: 'integer', nullable: !primary, defaultValue: null, comment: null, primary }
}

function detail(table: DbObject, columns: DbColumn[], foreignKeys: DbObjectDetail['foreignKeys'] = []): DbObjectDetail {
  return { object: table, columns, foreignKeys, indexes: [], estimatedRows: null, ddl: '' }
}

const users = object('users', 1)
const orders = object('Order"Items', 2, 'Sales Data')
const events = object('events', 3)
const catalog: SqlCatalog = {
  schemas: ['public', 'Sales Data'],
  objects: [
    users,
    orders,
    events,
    object('order_view', 4, 'Sales Data', 'view'),
    object('helper', 5, 'public', 'function'),
  ],
  details: [
    detail(users, [column('id', true), column('region', true), column('display_name')]),
    detail(
      orders,
      [column('User ID'), column('Region ID'), column('select'), column('Mixed"Name')],
      [
        {
          name: 'order_user',
          columns: ['User ID', 'Region ID'],
          schema: 'public',
          table: 'users',
          references: ['id', 'region'],
        },
      ],
    ),
    detail(events, [column('event_id', true)]),
  ],
}

function complete(marked: string, source = catalog, recent: readonly string[] = []) {
  const caret = marked.indexOf('|')
  const sql = marked.slice(0, caret) + marked.slice(caret + 1)
  return completeSql(sql, caret, source, recent)
}

test('uses aliases from all joins, including tables declared after the caret', () => {
  const tail = ' FROM public.users AS u JOIN "Sales Data"."Order""Items" "O" ON true LEFT JOIN events e ON true'
  expect(complete(`SELECT u.di|${tail}`).items).toMatchObject([{ kind: 'column', label: 'display_name' }])
  expect(complete(`SELECT "O".|${tail}`).items).toMatchObject([
    { kind: 'column', insert: '"User ID"', column: column('User ID'), foreign: true },
    { kind: 'column', insert: '"Region ID"', foreign: true },
    { kind: 'column', insert: '"select"', foreign: false },
    { kind: 'column', insert: '"Mixed""Name"' },
  ])
  expect(complete(`SELECT e.|${tail}`).items).toMatchObject([
    { kind: 'column', label: 'event_id', column: column('event_id', true) },
  ])
  expect(complete(`SELECT o.|${tail}`).items).toEqual([])
})

test('resolves a schema qualifier in a relation and a table qualifier in an expression', () => {
  expect(complete('SELECT * FROM "Sales Data".|').items).toMatchObject([
    { kind: 'table', insert: '"Order""Items"' },
    { kind: 'view', insert: 'order_view' },
  ])
  expect(complete('SELECT "Sales Data"."Order""Items"."Use|"').items).toMatchObject([
    { kind: 'column', insert: '"User ID"' },
  ])
  expect(complete('SELECT users.re| FROM public.users').items).toMatchObject([{ kind: 'column', insert: 'region' }])
})

test('replaces the entire current identifier using UTF-16 offsets', () => {
  const before = `SELECT '🌱', "O".`
  const after = ' FROM "Sales Data"."Order""Items" AS "O"'
  const result = complete(`${before}"Mi|xed""Name"${after}`)
  expect(result).toMatchObject({
    start: before.length,
    end: before.length + '"Mixed""Name"'.length,
    items: [{ insert: '"Mixed""Name"' }],
  })
  const incomplete = complete('SELECT * FROM "Sales Data"."Or|')
  expect(incomplete.items).toMatchObject([{ kind: 'table', insert: '"Order""Items"' }])
})

test('offers composite foreign-key conditions from either join direction and checks earlier joins', () => {
  const expression = '"O"."User ID" = u.id AND "O"."Region ID" = u.region'
  const targets = [
    'SELECT * FROM users u JOIN events e ON true JOIN "Sales Data"."Order""Items" "O" ON |',
    'SELECT * FROM "Sales Data"."Order""Items" AS "O" JOIN events e ON true JOIN users u ON |',
  ]
  for (const sql of targets) {
    expect(complete(sql, catalog, ['SELECT']).items[0]).toEqual({ kind: 'join', label: expression, insert: expression })
  }
  const firstJoin = 'SELECT * FROM users u JOIN events e ON | JOIN "Sales Data"."Order""Items" AS "O" ON true'
  expect(complete(firstJoin).items.some((item) => item.kind === 'join')).toBe(false)
})

test('keeps schema qualifications in a condition when the tables have no aliases', () => {
  const sql = 'SELECT * FROM public.users JOIN "Sales Data"."Order""Items" ON |'
  expect(complete(sql).items[0]).toMatchObject({
    kind: 'join',
    insert:
      '"Sales Data"."Order""Items"."User ID" = public.users.id AND "Sales Data"."Order""Items"."Region ID" = public.users.region',
  })
})

test('ignores aliases and semicolons in comments, literals, and other statements', () => {
  const sql = `SELECT * FROM events o; SELECT 'FROM events x; ''quote''', $$; FROM events x$$, x.| FROM
    /* FROM events x; /* nested */ JOIN events x */ public.users x -- JOIN events x;\n; SELECT * FROM events x`
  expect(complete(sql).items.map(({ insert }) => insert)).toEqual(['id', 'region', 'display_name'])
  expect(complete('SELECT * FROM events o; SELECT o.|').items).toEqual([])
})

test.each([
  "SELECT 'jo|in' FROM users",
  "SELECT 'unterminated|",
  "SELECT E'\\'jo|in'",
  'SELECT $tag$jo|in$tag$',
  'SELECT * FROM users -- jo|in',
  'SELECT /* jo|in */ FROM users',
  'SELECT /* unterminated|',
])('omits suggestions in literal or comment text (%s)', (sql) => {
  expect(complete(sql)).toEqual({ start: sql.indexOf('|'), end: sql.indexOf('|'), items: [] })
})

test('ranks recent completions first and keeps destructive keywords at the bottom', () => {
  const recent = ['DELETE', 'events', 'SELECT', 'DROP', 'TRUNCATE']
  const items = complete('|', catalog, recent).items
  expect(items.slice(0, 2).map(({ insert }) => insert)).toEqual(['events', 'SELECT'])
  expect(items.slice(-3).map(({ insert }) => insert)).toEqual(['DROP', 'TRUNCATE', 'DELETE'])
  expect(items.some(({ label }) => label === 'helper')).toBe(false)
  expect(complete('SE|').items[0]).toEqual({ kind: 'keyword', label: 'SELECT', insert: 'SELECT' })
})

test('caps matching results at 100 while keeping a recent match beyond the first page', () => {
  const inventory = Array.from({ length: 140 }, (_, index) => object(`record_${index}`, index + 1))
  const columns = Array.from({ length: 140 }, (_, index) => column(`field_${index}`))
  const source = { schemas: ['public'], objects: inventory, details: [detail(inventory[0]!, columns)] }
  const objects = complete('SELECT * FROM record_|', source, ['record_139']).items
  expect(objects).toHaveLength(100)
  expect(objects[0]).toMatchObject({ kind: 'table', insert: 'record_139' })
  const fields = complete('SELECT r.field_| FROM record_0 r', source, ['field_139']).items
  expect(fields).toHaveLength(100)
  expect(fields[0]).toMatchObject({ kind: 'column', insert: 'field_139' })
})
