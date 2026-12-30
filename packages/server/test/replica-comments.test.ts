import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { onTestFinished, test } from 'vitest'
import { migrate } from '../src/storage/migrations.js'
import { replica } from '../src/storage/replica.js'
import { repositories } from '../src/storage/repositories.js'
import { transactions } from '../src/storage/transactions.js'
import type { TicketComment } from '@pitter/protocol'
import { merge, visible, type Document } from '../src/storage/replica-state.js'

function comment(id: string, createdAt: number) {
  return { id, createdAt, body: 'same text' }
}

function peer() {
  const db = new DatabaseSync(':memory:')
  onTestFinished(() => db.close())
  migrate(db, 0)
  const sync = replica(db, transactions(db))
  sync.enable()
  return { db, sync, tickets: repositories(db, sync).tickets }
}

test('two ticket stores converge after replay and recover a legacy projection before the next edit', () => {
  const a = peer()
  const b = peer()
  const first = comment('first', 1)
  const base = {
    id: 'ticket',
    number: 1,
    title: 'Task',
    body: '',
    tag: '',
    status: 'todo' as const,
    assigneeId: null,
    link: '',
    order: 1,
    createdAt: 1,
    updatedAt: 1,
    comments: [first],
  }
  a.tickets.save(base.id, base, 1)
  b.sync.apply(a.sync.page(0).items)
  assert.deepEqual(b.tickets.list(), [base])
  const left = comment('left', 2)
  const right = comment('right', 2)
  a.tickets.save(base.id, { ...base, comments: [first, left] }, 1)
  b.tickets.save(base.id, { ...base, comments: [first, right] }, 1)
  const fromA = a.sync.page(0).items
  const fromB = b.sync.page(0).items
  a.sync.apply(fromB)
  b.sync.apply(fromA)
  const merged = a.sync.page(0)
  a.sync.apply(fromB)
  b.sync.apply(merged.items)
  assert.deepEqual(a.sync.page(merged.cursor).items, [])
  assert.deepEqual(a.tickets.list(), b.tickets.list())
  const comments = [first, left, right]
  assert.deepEqual(a.tickets.list()[0]!.comments, comments)

  const legacy = merged.items[0]!.fields.comments![0]!.value
  const workspace = { hostId: 'local', worktreeId: 'here' }
  a.db.prepare('UPDATE tickets SET value=?').run(JSON.stringify({ ...base, workspace, comments: legacy }))
  const reopened = replica(a.db, transactions(a.db))
  const tickets = repositories(a.db, reopened).tickets
  assert.deepEqual(tickets.list(), [{ ...base, workspace, comments }])
  assert.deepEqual(reopened.page(0), merged)
  const next = [...comments, comment('next', 3)]
  tickets.save(base.id, { ...tickets.list()[0]!, comments: next }, 1)
  b.sync.apply(reopened.page(merged.cursor).items)
  b.sync.apply(fromA)
  assert.deepEqual(b.tickets.list()[0]!.comments, next)
})

function ticket(author: string, comments: TicketComment[] | null, updatedAt: number): Document {
  const dot = (value: unknown) => [{ author, n: 1, value }]
  return {
    kind: 'tickets',
    id: 'ticket',
    clock: { [author]: 1 },
    deleted: false,
    fields: { comments: dot(comments), title: dot(author), updatedAt: dot(updatedAt) },
  }
}

test('concurrent ticket comments converge by time and id without repeating shared history', () => {
  const first = comment('original', 1)
  const a = ticket('a', [first, comment('z', 2)], 2)
  const b = ticket('b', [first, comment('b', 2), comment('a', 3)], 3)
  const expected = {
    comments: [first, comment('b', 2), comment('z', 2), comment('a', 3)],
    title: 'a',
    updatedAt: 3,
  }
  const merged = merge(a, b)
  assert.deepEqual(visible(merged), expected)
  assert.deepEqual(visible(merge(b, a)), expected)
  assert.deepEqual(visible(merge(merged, a)), expected)
  assert.equal(merged.fields.comments?.length, 2)
})

test('the visible limit does not discard concurrent revisions or reject the whole ticket', () => {
  const history = Array.from({ length: 99 }, (_, i) => comment(String(i), i))
  const a = ticket('a', [...history, comment('later', 101)], 101)
  const b = ticket('b', [...history, comment('earlier', 100)], 100)
  const merged = merge(a, b)
  assert.deepEqual(visible(merged).comments, [...history, comment('earlier', 100)])
  assert.deepEqual(merged.fields.comments, [...a.fields.comments!, ...b.fields.comments!])
})

test('an observed removal stays absent and a concurrent addition remains visible', () => {
  const a = ticket('a', [comment('old', 1)], 1)
  const removed = { ...ticket('b', null, 2), clock: { a: 1, b: 1 } }
  const next = merge(a, removed)
  assert.equal(Object.hasOwn(visible(next), 'comments'), false)
  const added = ticket('c', [comment('new', 3)], 3)
  assert.deepEqual(visible(merge(next, added)).comments, [comment('new', 3)])
})

test('a ticket deletion still suppresses observed comments and retains concurrent edits for recovery', () => {
  const a = ticket('a', [comment('old', 1)], 1)
  const b = ticket('b', [comment('offline', 2)], 2)
  const deleted = { ...a, clock: { a: 2 }, deleted: true, fields: {} }
  const merged = merge(deleted, merge(a, b))
  assert.equal(merged.deleted, true)
  assert.deepEqual(merged.fields.comments, b.fields.comments)
  assert.deepEqual(merge(merged, a), merged)
})
