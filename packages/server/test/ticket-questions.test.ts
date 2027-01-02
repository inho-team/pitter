import { expect, test } from 'vitest'
import { TicketsService } from '../src/teams/tickets.js'
import { TeamsService } from '../src/teams/teams.js'
import { pendingDeliveries } from '../src/teams/ticket-delivery.js'
import { tempStore } from './temp-store.js'

const user = { authorKind: 'user' } as const
const bot = { authorKind: 'member' } as const
const first = { prompt: 'Which day?', options: [{ label: 'Friday' }] }
const second = { prompt: 'Where?', options: [] }
test('the question survives reload and resumes the assignee after all decisions', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const member = teams.createMember({ name: 'Seoha', engine: 'claude' }).members[0]!
  const team = teams.createTeam({
    name: 'Support',
    color: 'purple',
    memberIds: [member.id],
    leadId: member.id,
    pickUp: 'assigned',
    autoStartTickets: true,
    defaultSpace: { hostId: 'h', worktreeId: 'w' },
  }).teams[0]!
  const service = new TicketsService(store, teams)
  const { id } = service.create({ title: 'Plan', assigneeId: member.id, teamId: team.id }).tickets[0]!
  const asked = service.comment(id, 'Decisions', bot, undefined, [first, second]).tickets[0]!
  expect(asked.status).toBe('needs_you')
  expect(asked.comments).toHaveLength(1)
  expect(asked.waitingAsk).toBe(asked.comments![0]!.id)
  expect(
    service
      .events(id, 0)
      .events.slice(-2)
      .map((e) => e.kind),
  ).toEqual(['status', 'commented'])
  service.reload()
  expect(service.snapshot({ status: 'needs_you' }).tickets[0]?.question).toEqual(asked.question)
  expect(() => service.patch(id, { status: 'done' })).toThrow()
  service.comment(id, 'A bot note', bot)
  const partial = service.comment(id, 'Where? → Home', user, undefined, undefined, asked.waitingAsk).tickets[0]!
  expect(partial.question?.decisions).toEqual([first])
  expect(pendingDeliveries(store)).toHaveLength(0)
  const done = service.comment(id, 'Friday', user).tickets[0]!
  expect(done.comments?.at(-1)).toMatchObject({ replyTo: asked.waitingAsk, body: 'Which day? → Friday' })
  expect(done.status).toBe('progress')
  expect(done.question).toBeUndefined()
  expect(done.waitingAsk).toBeUndefined()
  expect(pendingDeliveries(store)).toMatchObject([
    { memberId: member.id, kind: 'comment', text: expect.stringContaining('Where? → Home\nWhich day? → Friday') },
  ])
})
test('replacement rejects stale replies and imported and completed tickets cannot be asked', () => {
  const store = tempStore()
  const service = new TicketsService(store, new TeamsService(store))
  const { id } = service.create({ title: 'Plan' }).tickets[0]!
  const ask = (key: string) => service.comment(key, 'Check', bot, undefined, [first]).tickets[0]!
  const old = ask(id)
  const latest = ask(id)
  expect(() => service.comment(id, 'Yes', user, undefined, undefined, old.waitingAsk)).toThrow()
  expect(service.comment(id, 'Not an answer', user, old.waitingAsk).tickets[0]?.waitingAsk).toBe(latest.waitingAsk)
  service.comment(id, 'Tomorrow', user)
  service.patch(id, { status: 'done' })
  expect(() => ask(id)).toThrow()
  const external = service.create({ title: 'Issue', source: 'external' }).tickets.at(-1)!
  expect(() => ask(external.id)).toThrow()
  expect(service.snapshot().tickets.map((t) => t.status)).toEqual(['done', 'todo'])
})
