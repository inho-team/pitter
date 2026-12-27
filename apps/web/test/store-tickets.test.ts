import { DEFAULT_PERSONALITY, type Member, type Team, type Ticket } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
const member = (over: Partial<Member> = {}): Member => ({
  id: 'm1',
  name: 'Seoha',
  color: '#D0694A',
  role: '',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
  ...over,
})
const team: Team = {
  id: 't1',
  name: 'Release',
  color: 'purple',
  owns: '',
  memberIds: ['m1'],
  leadId: null,
  defaultSpace: { hostId: 'h1', worktreeId: 'wt-1' },
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
}
const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 'k1',
  number: 40,
  title: 'Record release notes',
  body: 'Write them.',
  tag: 'Release',
  status: 'todo',
  assigneeId: 'm1',
  link: '',
  order: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

async function setup(members: Member[] = [member()], tickets: Ticket[] = [ticket()]) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  fake.teams.teams = [team]
  fake.teams.members = members
  fake.tickets.tickets = tickets
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  return { fake, store }
}

test('loads tickets at start and follows tickets.changed', async () => {
  const { fake, store } = await setup()
  expect(store.get().tickets.map((t) => t.number)).toEqual([40])
  fake.emit({ v: 1, type: 'tickets.changed', tickets: [] })
  expect(store.get().tickets).toEqual([])
})

test('startTicket lets the server select and reserve the worktree instead of sending from a tab', async () => {
  const { fake, store } = await setup()
  store.selectWorktree({ hostId: 'h1', worktreeId: 'unrelated' })
  expect(store.startTicket('k1')).toBe('started')
  expect(store.startTicket('k1')).toBe('busy')
  expect(fake.ticketCalls).toEqual(['startTicket:k1'])
  expect(store.get().tabs).toEqual([])
})

test('desktop pickup selects delegation once and reopens the saved thread even after reassignment', async () => {
  const { fake, store } = await setup()
  const thread = { roomId: 'dm:m1', threadId: 'msg' }
  const saved = ticket({ thread, assigneeId: null })
  const opened: unknown[] = []
  const open = (value: unknown) => opened.push(value)
  const calls: unknown[] = []
  fake.client.tickets.start = async (id, delegate) => {
    calls.push([id, delegate])
    return { tickets: [saved] }
  }
  expect(store.startTicket('k1', open)).toBe('started')
  expect(store.startTicket('k1', open)).toBe('busy')
  await flush()
  fake.emit({ v: 1, type: 'tickets.changed', tickets: [saved] })
  expect(store.startTicket('k1', open)).toBe('started')
  expect(calls).toEqual([['k1', true]])
  expect(opened).toEqual([thread, thread])
})
test('startTicket without an assignee says so', async () => {
  const { store } = await setup([member()], [ticket({ assigneeId: null })])
  expect(store.startTicket('k1')).toBe('no-assignee')
  expect(store.get().tabs).toEqual([])
})

test('ticket mutations apply the returned snapshot', async () => {
  const { fake, store } = await setup()
  await store.createTicket({ title: 'New one' })
  expect(store.get().tickets.map((t) => t.title)).toEqual(['Record release notes', 'New one'])
  await store.patchTicket('k1', { status: 'done' })
  expect(store.get().tickets[0]!.status).toBe('done')
  await store.deleteTicket('k1')
  expect(store.get().tickets.map((t) => t.title)).toEqual(['New one'])
  expect(fake.ticketCalls).toHaveLength(3)
})

test('uses the ticket worktree and never repeats a server launch', async () => {
  const { store, fake } = await setup([member()], [ticket({ workspace: { hostId: 'h1', worktreeId: 'wt-2' } })])
  store.startTicket('k1')
  expect(fake.ticketCalls).toEqual(['startTicket:k1'])
  const before = fake.sent.length
  fake.emit({ v: 1, type: 'tickets.changed', tickets: [ticket({ dispatch: 'starting' })] })
  expect(store.startTicket('k1')).toBe('busy')
  expect(fake.sent).toHaveLength(before)
})

test('refresh clears a missing selection only on the refreshed host', async () => {
  const { store } = await setup()
  const ref = { hostId: 'h1', worktreeId: 'gone' }
  store.selectWorktree(ref)
  await store.refreshTree('h2')
  expect(store.get().selectedWorktree).toEqual(ref)
  await store.refreshTree('h1')
  expect(store.get().selectedWorktree).toBeUndefined()
})
