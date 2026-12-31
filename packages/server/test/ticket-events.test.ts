import { expect, test, vi } from 'vitest'
import { TicketsService } from '../src/teams/tickets.js'
import { tempStore } from './temp-store.js'

function rig() {
  const store = tempStore()
  const service = () => new TicketsService(store, { member() {} }, () => 42)
  const tickets = service()
  const ticket = tickets.create({ title: 'First', assigneeId: 'worker' }).tickets[0]!
  return { store, service, tickets, ticket, id: ticket.id }
}

test('ticket changes survive reload with exclusive cursors and separate non-user activity', () => {
  const { service, tickets, ticket, id } = rig()
  expect(ticket.lastEventId).toBeGreaterThan(0)
  expect(ticket.othersLastEventId).toBeUndefined()
  tickets.patch(id, { status: 'review', link: 'PR #9', title: 'Updated' }, 'run')
  tickets.patch(id, { status: 'review' })
  tickets.dispatchState(id, { dispatch: 'waiting' })
  tickets.unassign('worker')
  const before = tickets.find(id)!.lastEventId
  tickets.comment(id, '<img src=x>', 'Pitter')
  const reopened = service()
  expect(reopened.find(id)!.othersLastEventId).toBe(before)
  const page = reopened.events(id, ticket.lastEventId)
  expect(page.events.map((e) => e.kind)).toEqual(['status', 'linked', 'edited', 'dispatch', 'reassigned', 'commented'])
  expect(page.events[0]).toMatchObject({ actor: { kind: 'workflow', id: 'run' }, data: { from: 'todo', to: 'review' } })
  expect(page.events.at(-1)?.data).toMatchObject({ body: '<img src=x>' })
  expect(reopened.events(id, page.nextAfter).events).toEqual([])
})

test('pages stop at 50 and isolate tickets even with identical timestamps', () => {
  const { tickets, id } = rig()
  tickets.create({ title: 'Other' })
  for (let i = 0; i < 51; i++) tickets.patch(id, { title: String(i) })
  const first = tickets.events(id)
  expect(first.events).toHaveLength(50)
  expect(first.hasMore).toBe(true)
  const last = tickets.events(id, first.nextAfter)
  expect(last.events).toHaveLength(2)
  expect(last.hasMore).toBe(false)
  tickets.delete(id)
  expect(() => tickets.events(id)).toThrow()
})

test('a failed event write rolls back the document and suppresses notifications', () => {
  const { tickets, id, store, service } = rig()
  const notify = vi.fn()
  tickets.on('tickets', notify)
  vi.spyOn(store.ticketEvents, 'append').mockImplementationOnce(() => {
    throw Error('disk full')
  })
  expect(() => tickets.patch(id, { status: 'done' })).toThrow('disk full')
  expect(service().find(id)?.status).toBe('todo')
  expect(tickets.events(id).events).toHaveLength(1)
  expect(notify).not.toHaveBeenCalled()
})

test('upgrading comments preserves IDs and authors exactly once through reopen and reload', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { openStore } = await import('../src/storage/store.js')
  const dir = mkdtempSync(join(tmpdir(), 'pitter-ticket-events-'))
  try {
    const original = openStore(dir)
    const comments = [
      { id: 'a', body: 'same', createdAt: 1, authorName: 'CLI' },
      { id: 'b', body: 'same', createdAt: 2, authorName: 'Helper', authorId: 'm1', authorKind: 'bot' },
    ]
    const fixture = rig()
    const ticket = fixture.store.tickets.list()[0]!
    original.tickets.save(ticket.id, { ...ticket, comments }, 1)
    original.close()
    const db = new DatabaseSync(join(dir, 'pitter.db'))
    db.exec('DROP TABLE ticket_events; PRAGMA user_version=13')
    db.close()
    for (let i = 0; i < 2; i++) {
      const store = openStore(dir)
      try {
        expect(store.ticketEvents.page(ticket.id, 0).events).toMatchObject([
          { kind: 'commented', createdAt: 1, actor: { kind: 'cli' }, data: { commentId: 'a' } },
          {
            kind: 'commented',
            createdAt: 2,
            actor: { kind: 'bot', id: 'm1', name: 'Helper' },
            data: { commentId: 'b' },
          },
        ])
        const service = new TicketsService(store, { member() {} })
        service.reload()
        expect(service.events(ticket.id).events).toHaveLength(2)
        expect(service.find(ticket.id)?.comments).toEqual(comments)
      } finally {
        store.close()
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
