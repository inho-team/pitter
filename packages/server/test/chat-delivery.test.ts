import { expect, test, vi } from 'vitest'
import { setup, ses } from './alert-fixture.js'
import { tempStore } from './temp-store.js'
import { TicketsService } from '../src/teams/tickets.js'
import { TeamsService } from '../src/teams/teams.js'
import { startChannelServer } from './channel-server-fixture.js'
import { channelRequest } from './channel-request.js'
import type { TeamsSnapshot, TicketsSnapshot } from '@pitter/protocol'
import { pendingDeliveries, acknowledge } from '../src/teams/ticket-delivery.js'

test('only the directly requested turn sends a workspace completion', () => {
  let direct = false
  const { a, sent } = setup({}, { directTurn: () => direct })
  const finish = () => {
    a.onAgents('h1', [ses('s1', 'working')])
    a.onAgents('h1', [ses('s1', 'idle')])
  }
  finish()
  expect(sent).toEqual([])
  direct = true
  finish()
  expect(sent.map((x) => x.kind)).toEqual(['workDone'])
})

test('a committed comment identifies the author, reply and mentioned bot', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const bot = teams.createMember({ name: 'Seoha', engine: 'claude' }).members[0]!
  const tickets = new TicketsService(store, teams)
  const ticket = tickets.create({ title: 'Review' }).tickets[0]!
  const receive = vi.fn()
  tickets.on('ticketEvent', receive)
  tickets.comment(ticket.id, '@Seoha review please', { authorKind: 'user', authorName: 'Pitter' })
  expect(receive.mock.calls.map(([e]) => e.kind)).toEqual(['comment'])
  expect(receive.mock.calls[0]![0].comment).toMatchObject({ authorKind: 'user', mentions: [bot.id] })
})

test('a review comment reaches the assignee and mentioned bot once through the existing channel queue', async () => {
  const { t, hostId, sent } = await startChannelServer(() => 'checked', undefined, false, true)
  try {
    const { json, channels } = channelRequest(t)
    await json('members', { name: 'First', engine: 'claude' })
    const { members } = await json<TeamsSnapshot>('members', { name: 'Second', engine: 'codex' })
    const [first, second] = members
    const { teams } = await json<TeamsSnapshot>('teams', {
      name: 'Review',
      color: 'purple',
      memberIds: members.map((x) => x.id),
      leadId: first!.id,
      pickUp: 'assigned',
      autoStartTickets: true,
      defaultSpace: { hostId, worktreeId: 'wt-1' },
    })
    const { tickets } = await json<TicketsSnapshot>('tickets', {
      title: 'Check login',
      status: 'review',
      teamId: teams[0]!.id,
      assigneeId: first!.id,
    })
    await json('tickets/' + tickets[0]!.id + '/comments', { body: '@Second check again' })
    await expect
      .poll(() => [...sent.values()].filter((x) => x.includes('check again')).length, { timeout: 4000 })
      .toBe(2)
    const snapshot = await channels()
    const ids = snapshot.messages.filter((x) => x.text.includes('check again')).map((x) => x.id)
    expect(
      snapshot.runs
        .filter((x) => ids.includes(x.messageId))
        .map((x) => x.memberId)
        .sort(),
    ).toEqual([first!.id, second!.id].sort())
  } finally {
    await t.server.close()
  }
})

test('concurrent peer comments converge without waking a second copy of a bot', () => {
  const node = () => {
    const store = tempStore()
    const tickets = new TicketsService(store, new TeamsService(store))
    store.replica.onChange(() => tickets.reload())
    store.replica.enable()
    return { tickets, sync: store.replica }
  }
  const a = node(),
    b = node()
  const { id } = a.tickets.create({ title: 'Review' }).tickets[0]!
  const initial = a.sync.page(0)
  b.sync.apply(initial.items)
  a.tickets.comment(id, 'first', 'Pitter')
  b.tickets.comment(id, 'second', 'Pitter')
  const receive = vi.fn()
  b.tickets.on('ticketEvent', receive)
  b.sync.apply(a.sync.page(initial.cursor).items)
  a.sync.apply(b.sync.page(0).items)
  expect(
    b.tickets
      .find(id)
      ?.comments?.map((x) => x.body)
      .sort(),
  ).toEqual(['first', 'second'])
  expect(a.tickets.find(id)?.comments).toEqual(b.tickets.find(id)?.comments)
  expect(receive).not.toHaveBeenCalled()
})

function routing() {
  const store = tempStore()
  const teams = new TeamsService(store)
  const a = teams.createMember({ name: 'First', engine: 'claude' }).members[0]!
  const b = teams.createMember({ name: 'Second', engine: 'claude' }).members[1]!
  const team = teams.createTeam({
    name: 'Pair',
    color: 'purple',
    memberIds: [a.id, b.id],
    pickUp: 'assigned',
    leadId: a.id,
    autoStartTickets: true,
    defaultSpace: { hostId: 'here', worktreeId: 'repo' },
  }).teams[0]!
  const tickets = new TicketsService(store, teams)
  const { id } = tickets.create({ title: 'Check', teamId: team.id, assigneeId: a.id }).tickets[0]!
  const actor = (member: typeof a) => ({ authorId: member.id, authorName: member.name, authorKind: 'member' as const })
  return { store, teams, tickets, id, a, b, actor }
}
test('two round trips stop at four bot comments, then a human restarts delivery', () => {
  const { store, tickets, id, a, b, actor } = routing()
  for (let i = 0; i < 6; i++) {
    const writer = i % 2 ? a : b
    tickets.comment(id, i % 2 ? '@Second check' : '@First check', actor(writer))
  }
  expect(pendingDeliveries(store).map((d) => d.memberId)).toEqual([a.id, b.id, a.id, b.id])
  expect(tickets.find(id)?.comments).toHaveLength(6)
  tickets.comment(id, 'try again', { authorKind: 'user' })
  expect(pendingDeliveries(store)).toHaveLength(5)
})
test('a reply returns to its author, never to itself, and external and closed tickets stay quiet', () => {
  const { store, tickets, id, a, b, actor } = routing()
  tickets.comment(id, 'my own note', actor(a))
  expect(pendingDeliveries(store)).toEqual([])
  tickets.comment(id, 'question', actor(b))
  const question = tickets.find(id)!.comments!.at(-1)!
  tickets.comment(id, 'answer', actor(a), question.id)
  expect(pendingDeliveries(store).map((d) => d.memberId)).toEqual([a.id, b.id])
  expect(() => tickets.comment(id, 'bad', actor(a), 'missing')).toThrow()
  const other = tickets.trackExternal('Issue', 'remote')
  tickets.comment(other.id, '@First run', { authorKind: 'external' })
  tickets.patch(id, { status: 'done' })
  const count = pendingDeliveries(store).length
  tickets.comment(id, '@Second run', { authorKind: 'user' })
  expect(pendingDeliveries(store)).toHaveLength(count)
})
test.each(['progress', 'review'] as const)(
  'reassignment during %s preserves the previous conversation and survives reloading',
  (status) => {
    const { store, teams, tickets, id, a, b } = routing()
    tickets.patch(id, { status })
    for (const d of pendingDeliveries(store)) acknowledge(store, d.id)
    const thread = { roomId: 'dm:' + a.id, threadId: 'old' }
    tickets.dispatchState(id, { thread })
    tickets.patch(id, { assigneeId: b.id })
    const restored = new TicketsService(store, teams)
    expect(restored.find(id)).toMatchObject({ status, thread, assigneeId: b.id })
    expect(pendingDeliveries(store).map((d) => [d.memberId, d.kind])).toEqual([
      [a.id, 'notice'],
      [b.id, 'assignment'],
    ])
  },
)
