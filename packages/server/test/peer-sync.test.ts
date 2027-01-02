import { emptyChannels } from '@pitter/protocol'
import { WorkflowsService } from '../src/workflows/workflows.js'
import { expect, test, vi } from 'vitest'
import { tempStore } from './temp-store.js'
import { TicketsService } from '../src/teams/tickets.js'
import { TeamsService } from '../src/teams/teams.js'

function shared(tickets: TicketsService) {
  return tickets.snapshot().tickets.map(({ lastEventId, othersLastEventId, ...ticket }) => {
    const events = tickets.events(ticket.id).events
    expect(lastEventId).toBe(events.at(-1)?.id)
    expect(othersLastEventId).toBe(events.findLast((e) => e.actor.kind !== 'user')?.id)
    return ticket
  })
}

function node() {
  const store = tempStore()
  const teams = new TeamsService(store)
  const tickets = new TicketsService(store, teams)
  store.replica.onChange(() => {
    teams.reload()
    tickets.reload()
  })
  store.replica.enable()
  return { store, teams, tickets, sync: store.replica }
}

test('offline edits merge across three independent databases without triggering jobs or echo loops', () => {
  const a = node(),
    b = node(),
    c = node()
  const trigger = vi.fn()
  b.tickets.on('ticketEvent', trigger)
  const ticket = a.tickets.create({ title: 'first', roomId: 'dm:bot', teamId: 't', source: 'channel' }).tickets[0]!
  const initial = a.sync.page(0)
  b.sync.apply(initial.items)
  expect(shared(b.tickets)).toEqual(shared(a.tickets))
  expect(b.tickets.events(ticket.id).events).toMatchObject([{ kind: 'made', actor: { kind: 'peer' } }])
  expect(trigger).not.toHaveBeenCalled()
  a.tickets.patch(ticket.id, { title: 'on A' })
  b.tickets.patch(ticket.id, { body: 'on B' })
  b.sync.apply(a.sync.page(initial.cursor).items)
  c.sync.apply(b.sync.page(0).items)
  a.sync.apply(c.sync.page(0).items)
  expect(a.tickets.find(ticket.id)).toMatchObject({ title: 'on A', body: 'on B' })
  expect(shared(c.tickets)).toEqual(shared(a.tickets))
  const cursor = a.sync.page(0).cursor
  a.sync.apply(b.sync.page(0).items)
  expect(a.sync.page(cursor).items).toEqual([])
})

test('simultaneous changes preserve both values, and an offline delete beats a stale update', () => {
  const a = node(),
    b = node()
  const { id } = a.tickets.create({ title: 'start' }).tickets[0]!
  b.sync.apply(a.sync.page(0).items)
  a.tickets.patch(id, { title: 'A' })
  b.tickets.patch(id, { title: 'B' })
  const fromA = a.sync.page(0)
  a.sync.apply(b.sync.page(0).items)
  b.sync.apply(fromA.items)
  expect(shared(a.tickets)).toEqual(shared(b.tickets))
  expect(
    a.sync
      .conflicts()
      .find((x) => x.field === 'title')
      ?.values.sort(),
  ).toEqual(['A', 'B'])
  a.tickets.patch(id, { title: 'resolved' })
  b.sync.apply(a.sync.page(0).items)
  expect(b.sync.conflicts()).toEqual([])
  b.tickets.patch(id, { body: 'unsent draft' })
  const stale = b.sync.page(0)
  a.tickets.delete(id)
  a.sync.apply(stale.items)
  b.sync.apply(a.sync.page(0).items)
  expect(b.tickets.snapshot().tickets).toEqual([])
  expect(a.sync.conflicts().some((x) => x.values.includes('unsent draft'))).toBe(true)
})

test('numbers remain unique locally, private state never enters a page, invalid batches roll back', () => {
  const a = node(),
    b = node()
  a.store.setSetting('secret', 'PRIVATE')
  a.store.mailSecrets.save('id', { id: 'id', password: 'PRIVATE' }, 1)
  a.tickets.create({ title: 'A' })
  b.tickets.create({ title: 'B' })
  const page = a.sync.page(0)
  expect(JSON.stringify(page)).not.toContain('PRIVATE')
  expect(() => b.sync.apply([...page.items, { ...page.items[0], kind: 'mail_secrets' }])).toThrow()
  expect(b.store.tickets.list()).toHaveLength(1)
  b.sync.apply(page.items)
  expect(
    b.tickets
      .snapshot()
      .tickets.map((t) => t.number)
      .sort(),
  ).toEqual([1, 2])
  expect(b.tickets.create({ title: 'C' }).tickets.at(-1)?.number).toBe(3)
})

test('members sync with automatic, explicitly selected and cleared prompt profiles', () => {
  const a = node(),
    b = node()
  const member = a.teams.createMember({ name: 'Writer', engine: 'codex' }).members.find((m) => m.name === 'Writer')!
  b.sync.apply(a.sync.page(0).items)
  expect(b.teams.member(member.id).promptProfile).toBeUndefined()
  a.teams.patchMember(member.id, { promptProfile: 'kimi' })
  b.sync.apply(a.sync.page(0).items)
  expect(b.teams.member(member.id).promptProfile).toBe('kimi')
  a.teams.patchMember(member.id, { promptProfile: null })
  b.sync.apply(a.sync.page(0).items)
  expect(b.teams.member(member.id).promptProfile).toBeUndefined()
})

test('channel history arrives without task dispatch, private media, local worktrees or bot permissions', () => {
  const a = node(),
    b = node()
  const member = a.teams
    .createMember({ name: 'Companion', engine: 'codex' })
    .members.find((m) => m.name === 'Companion')!
  const team = a.teams.createTeam({
    name: 'Desk',
    color: 'blue',
    memberIds: [member.id],
    leadId: member.id,
    defaultSpace: { hostId: 'PRIVATE', worktreeId: 'PRIVATE' },
  }).teams[0]!
  const base = emptyChannels()
  base.rooms.push({
    id: 'room',
    name: 'Desk',
    leadId: member.id,
    participants: [{ memberId: member.id, ref: { hostId: 'PRIVATE', worktreeId: 'PRIVATE' } }],
  })
  base.messages.push({
    id: 'post',
    roomId: 'room',
    author: null,
    name: '',
    threadId: 'post',
    at: 1,
    text: 'Hello',
    targets: [member.id],
    sessionId: 'PRIVATE',
  })
  base.profiles.push({ memberId: member.id, access: 'auto', effort: 'PRIVATE', limit: 1 })
  a.store.setSetting('pitter.channels.v1', base)
  const page = a.sync.page(0)
  expect(JSON.stringify(page)).not.toContain('PRIVATE')
  b.sync.apply(page.items)
  expect(b.teams.member(member.id).name).toEqual('Companion')
  expect(b.teams.team(team.id).defaultSpace).toBeNull()
  const seen = b.store.getSetting('pitter.channels.v1', emptyChannels())
  expect(seen.messages.map((m) => m.text)).toEqual(['Hello'])
  expect(seen.rooms[0]?.participants[0]?.ref).toBeNull()
  expect(seen.runs).toEqual([])
  expect(seen.profiles).toEqual([])
})
test('automatic triggers run only on the creator and a daily claim survives engine recreation', () => {
  const a = node(),
    b = node()
  const owners = { team: () => ({ workflow: 'blank' as const, memberIds: [] }), member: () => ({}), people: () => [] }
  const source = new WorkflowsService(a.store, owners)
  const wf = source.ensure('member', 'm', { name: 'Reminder', nodes: [], edges: [] }).workflows[0]!
  b.sync.apply(a.sync.page(0).items)
  const copy = new WorkflowsService(b.store, owners)
  expect(copy.workflow(wf.id).name).toBe('Reminder')
  expect(copy.workflow(wf.id).on).toBe(false)
  expect(() => copy.setOn(wf.id, true)).toThrow(/created/)
  expect(copy.claimDaily(wf.id, 'n', 'today')).toBe(false)
  expect(source.claimDaily(wf.id, 'n', 'today')).toBe(true)
  expect(new WorkflowsService(a.store, owners).claimDaily(wf.id, 'n', 'today')).toBe(false)
})

test('each of three computers can go offline in turn without blocking the other pair', () => {
  const computers = [node(), node(), node()]
  const positions = new Map<string, number>()
  function push(sender: ReturnType<typeof node>, receiver: ReturnType<typeof node>) {
    const key = sender.sync.identity() + receiver.sync.identity()
    for (;;) {
      const page = sender.sync.page(positions.get(key) ?? 0)
      if (!page.items.length) break
      receiver.sync.apply(page.items)
      positions.set(key, page.cursor)
    }
  }
  for (const offline of computers) {
    const [first, second] = computers.filter((x) => x !== offline)
    const before = offline.tickets.snapshot().tickets.length
    for (let i = 0; i < 35; i++) first!.tickets.create({ title: 'Batch ' + i })
    const own = offline.tickets.create({ title: 'Disconnected' }).tickets.at(-1)!
    push(first!, second!)
    expect(second!.tickets.snapshot().tickets).toHaveLength(before + 35)
    expect(offline.tickets.snapshot().tickets).toHaveLength(before + 1)
    push(offline, second!)
    push(second!, first!)
    push(first!, offline)
    for (const computer of computers) {
      expect(computer.tickets.snapshot().tickets).toHaveLength(before + 36)
      expect(computer.tickets.find(own.id)?.title).toBe(own.title)
    }
  }
})

test('a member synced by an older device starts with the current engine and its own model defaults', () => {
  const a = node()
  const b = node()
  const { id } = a.teams.createMember({ name: 'Robin', engine: 'codex', model: 'previous', promptProfile: 'gpt' })
    .members[0]!
  const doc = a.sync.read('members', id)!
  doc.fields.engine![0]!.value = 'gemini'
  doc.fields.promptProfile![0]!.value = 'gemini'
  b.sync.apply([doc])
  expect(b.teams.member(id)).toMatchObject({ name: 'Robin', engine: 'antigravity', promptProfile: 'antigravity' })
  expect(b.teams.member(id).model).toBeUndefined()
})
