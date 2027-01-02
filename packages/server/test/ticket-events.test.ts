import { expect, test, vi } from 'vitest'
import { TicketsService } from '../src/teams/tickets.js'
import { TeamsService } from '../src/teams/teams.js'
import { pendingDeliveries } from '../src/teams/ticket-delivery.js'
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
  tickets.comment(id, '<img src=x>', { authorKind: 'user', authorName: 'Pitter' })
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

test('a set of tickets is announced only after all of them are saved, and a failed write leaves nothing', () => {
  const { tickets, store, service } = rig()
  const seen: string[] = []
  tickets.on('ticketEvent', (e: { kind: string; ticket: { title: string } }) =>
    seen.push(`${e.kind} ${e.ticket.title} ${store.tickets.list().length}`),
  )
  const inputs = [{ title: 'A' }, { title: 'B', assigneeId: 'worker' }, { title: 'C' }]
  const append = store.ticketEvents.append
  let writes = 0
  const spy = vi.spyOn(store.ticketEvents, 'append').mockImplementation((...a) => {
    if (++writes === 3) throw Error('disk full')
    return append(...a)
  })
  const request = { id: 'r1', digest: 'd' }
  expect(() => tickets.createSet(inputs, { authorKind: 'user' }, request)).toThrow('disk full')
  spy.mockRestore()
  expect(seen).toEqual([])
  expect(
    service()
      .snapshot()
      .tickets.map((t) => t.title),
  ).toEqual(['First'])
  expect(tickets.createSet(inputs, { authorKind: 'user' }, request).map((t) => t.number)).toEqual([2, 3, 4])
  expect(seen).toEqual(['created A 4', 'created B 4', 'assigned B 4', 'created C 4'])
  expect(
    service()
      .createSet(inputs, { authorKind: 'user' }, request)
      .map((t) => t.number),
  ).toEqual([2, 3, 4])
  expect(service().snapshot().tickets).toHaveLength(4)
})

test('member replies commit their author, mentions and queued delivery with the activity', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const first = teams.createMember({ name: 'First', engine: 'claude' }).members[0]!
  const second = teams.createMember({ name: 'Second', engine: 'claude' }).members[1]!
  const team = teams.createTeam({
    name: 'Pair',
    color: 'purple',
    memberIds: [first.id, second.id],
    pickUp: 'assigned',
    leadId: first.id,
    autoStartTickets: true,
    defaultSpace: { hostId: 'here', worktreeId: 'repo' },
  }).teams[0]!
  const tickets = new TicketsService(store, teams)
  const { id } = tickets.create({ title: 'Review', teamId: team.id, assigneeId: first.id }).tickets[0]!
  const actor = { authorKind: 'member' as const, authorId: second.id, authorName: second.name }
  tickets.comment(id, 'Ready', { authorKind: 'user' })
  const before = tickets.find(id)!
  const replyTo = before.comments![0]!.id
  const pending = pendingDeliveries(store)
  const save = store.setSetting.bind(store)
  const spy = vi.spyOn(store, 'setSetting').mockImplementation((key, value) => {
    if (Array.isArray(value) && value.some((delivery) => delivery.ticketId === id)) throw Error('queue unavailable')
    save(key, value)
  })
  const reply = () => tickets.comment(id, '@First check', actor, replyTo)
  expect(reply).toThrow('queue unavailable')
  spy.mockRestore()
  expect(tickets.events(id, before.lastEventId).events).toEqual([])
  expect(store.tickets.list()[0]?.comments).toEqual(before.comments)
  expect(pendingDeliveries(store)).toEqual(pending)
  reply()
  expect(tickets.events(id, before.lastEventId).events).toMatchObject([
    {
      kind: 'commented',
      actor: { kind: 'member', id: second.id, name: second.name },
      data: { replyTo, mentions: [first.id] },
    },
  ])
  expect(pendingDeliveries(store).slice(pending.length)).toMatchObject([{ author: actor, memberId: first.id }])
  expect(tickets.find(id)?.othersLastEventId).toBe(tickets.find(id)?.lastEventId)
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
      { id: 'b', body: 'same', createdAt: 2, authorName: 'Helper', authorId: 'm1', authorKind: 'member' as const },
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
            actor: { kind: 'member', id: 'm1', name: 'Helper' },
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
