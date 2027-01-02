import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CliTicket, TeamsSnapshot } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ChannelService } from '../src/channels/channels.js'
import { startChannelServer } from './channel-server-fixture.js'
import { TOKEN } from './helpers.js'

type Reply = { ticket: CliTicket; tickets: CliTicket[]; message?: string }

async function rig() {
  const {
    t: { server },
    dataDir,
    hostId,
    sent,
  } = await startChannelServer(() => 'Ready.')
  onTestFinished(() => server.close())
  const conn = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }
  const ask = async <T>(token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(server.url + path, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json()) as T }
  }
  const cli = (method: string, path: string, body?: unknown) => ask<Reply>(conn.token, method, `/cli/v1${path}`, body)
  const ui = <T>(method: string, path: string, body?: unknown) => ask<T>(TOKEN, method, `/api/v1${path}`, body)
  const list = async () => (await cli('GET', '/tickets')).body.tickets
  const member = async (name: string) =>
    (await ui<TeamsSnapshot>('POST', '/members', { name, engine: 'claude' })).body.members.find((m) => m.name === name)!
  /** Writes to the bot, which opens its session in that conversation. */
  async function botSession() {
    const bot = await member('Seoha')
    const roomId = `dm:${bot.id}`
    const dmRef = { hostId, worktreeId: 'wt-1' }
    await ui('POST', '/channels', { kind: 'post', id: randomUUID(), roomId, text: 'Split this up', dmRef })
    await vi.waitFor(() => expect(sent.size).toBe(1))
    return { roomId, me: [...sent.keys()][0]! }
  }
  return { cli, ui, list, member, botSession, hostId }
}

const titles = (tickets: CliTicket[]) => tickets.map((t) => `${t.key} ${t.title}`)

test('one call creates every ticket in order with its own fields', async () => {
  const t = await rig()
  await t.member('Min')
  const rows = [
    { title: 'Design', body: 'Goal', tag: 'ui', assignee: 'Min' },
    { title: 'Build', status: 'review', worktreeId: 'wt-1' },
    { title: 'Check', teamId: 'team', roomId: 'dm:x' },
  ]
  const made = await t.cli('POST', '/tickets/set', { requestId: randomUUID(), rows })
  expect(made.status).toBe(200)
  expect(made.body.tickets).toMatchObject([
    { key: 'PIT-1', title: 'Design', body: 'Goal', tag: 'ui', assignee: 'Min', status: 'todo', source: 'cli' },
    { key: 'PIT-2', title: 'Build', status: 'review', workspace: { hostId: t.hostId, worktreeId: 'wt-1' } },
    { key: 'PIT-3', title: 'Check', teamId: 'team', roomId: 'dm:x' },
  ])
  expect(await t.list()).toEqual(made.body.tickets)
})

test.each([
  ['an unknown assignee', { title: 'C', assignee: 'nobody' }, 'Row 3: Unknown or ambiguous assignee'],
  ['an unknown worktree', { title: 'C', worktreeId: 'gone' }, 'Row 3: No such worktree: gone'],
  ['a device without a worktree', { title: 'C', host: 'here' }, 'Row 3: Choose a worktree'],
  ['an empty title', { title: ' ' }, 'Row 3: title'],
  ['an unknown field', { title: 'C', priority: 1 }, 'Row 3: Unrecognized key'],
])('%s creates nothing, names the row and uses up no number', async (_name, bad, message) => {
  const t = await rig()
  const rows = [{ title: 'A' }, { title: 'B' }, bad]
  const failed = await t.cli('POST', '/tickets/set', { requestId: randomUUID(), rows })
  expect(failed.status).toBeGreaterThanOrEqual(400)
  expect(failed.body.message).toContain(message)
  expect(await t.list()).toEqual([])
  expect((await t.cli('POST', '/tickets', { title: 'Next' })).body.ticket.key).toBe('PIT-1')
})

test('accepts 1 to 20 tickets', async () => {
  const t = await rig()
  const send = (count: number) =>
    t.cli('POST', '/tickets/set', { requestId: randomUUID(), rows: Array(count).fill({ title: 'A' }) })
  expect((await send(0)).status).toBe(400)
  expect((await send(21)).status).toBe(400)
  expect(await t.list()).toEqual([])
  expect((await send(20)).body.tickets).toHaveLength(20)
})

test('repeating a request returns the first tickets, and a changed one is refused', async () => {
  const t = await rig()
  const min = await t.member('Min')
  const request = { requestId: randomUUID(), rows: [{ title: 'A', assignee: 'Min' }, { title: 'B' }] }
  const [first, second] = await Promise.all([
    t.cli('POST', '/tickets/set', request),
    t.cli('POST', '/tickets/set', request),
  ])
  expect(titles(first.body.tickets)).toEqual(['PIT-1 A', 'PIT-2 B'])
  expect(titles(second.body.tickets)).toEqual(titles(first.body.tickets))
  // The assignee may be gone by the time the command is repeated.
  await t.ui('DELETE', `/members/${min.id}`)
  expect(titles((await t.cli('POST', '/tickets/set', request)).body.tickets)).toEqual(['PIT-1 A', 'PIT-2 B'])
  const changed = await t.cli('POST', '/tickets/set', { ...request, rows: [{ title: 'C' }] })
  expect([changed.status, changed.body.message]).toEqual([400, expect.stringContaining('Same request ID')])
  expect(await t.list()).toHaveLength(2)
})

test('the text and the work location of a ticket can be changed later', async () => {
  const t = await rig()
  await t.cli('POST', '/tickets', { title: 'Old', body: 'Before', tag: 'ui', worktreeId: 'wt-1' })
  const edited = await t.cli('PATCH', '/tickets/PIT-1', { title: 'New', body: 'After' })
  const workspace = { hostId: t.hostId, worktreeId: 'wt-1' }
  expect(edited.body.ticket).toMatchObject({ title: 'New', body: 'After', tag: 'ui', status: 'todo', workspace })
  const moved = await t.cli('PATCH', '/tickets/PIT-1', { worktreeId: 'other', host: t.hostId })
  expect(moved.body.ticket).toMatchObject({ title: 'New', workspace: { ...workspace, worktreeId: 'other' } })
  for (const bad of [{ worktreeId: 'gone', title: 'X' }, { host: t.hostId }, { title: ' ' }])
    expect((await t.cli('PATCH', '/tickets/PIT-1', bad)).status).toBeGreaterThanOrEqual(400)
  expect((await t.list())[0]).toEqual(moved.body.ticket)
})

test('a ticket from a bot is connected to the conversation the bot works in', async () => {
  const t = await rig()
  const { roomId, me } = await t.botSession()
  const room = async (body: object) => (await t.cli('POST', '/tickets', { title: 'A', ...body })).body.ticket.roomId
  expect(await room({ me })).toBe(roomId)
  expect(await room({ me, roomId: 'chosen' })).toBe('chosen')
  expect(await room({ me: 'another-session' })).toBeUndefined()
  expect(await room({})).toBeUndefined()
  const rows = [{ title: 'B' }, { title: 'C', roomId: 'chosen' }]
  const set = await t.cli('POST', '/tickets/set', { requestId: randomUUID(), me, rows })
  expect(set.body.tickets.map((x) => x.roomId)).toEqual([roomId, 'chosen'])
})

test('a session used in several conversations is not guessed at', async () => {
  const t = await rig()
  const { me } = await t.botSession()
  const real = ChannelService.prototype.snapshot
  const spy = vi.spyOn(ChannelService.prototype, 'snapshot').mockImplementation(function (this: ChannelService) {
    const data = real.call(this)
    return { ...data, sessions: data.sessions.flatMap((s) => [s, { ...s, roomId: 'second-room' }]) }
  })
  onTestFinished(() => spy.mockRestore())
  const made = await t.cli('POST', '/tickets', { title: 'A', me })
  expect(made.status).toBe(200)
  expect(made.body.ticket.roomId).toBeUndefined()
})

test('ask and answer across the CLI and the ticket screen', async () => {
  const t = await rig()
  const created = await t.ui<{ tickets: { id: string }[] }>('POST', '/tickets', { title: 'Review' })
  const path = '/tickets/' + created.body.tickets[0]!.id
  const ask = [{ prompt: 'Send when?', options: [{ label: 'Today' }] }]
  const asked = await t.cli('POST', '/tickets/PIT-1/comments', { body: 'Ready', ask })
  expect(asked.status).toBe(200)
  const q = asked.body.ticket.question!
  expect(q.decisions).toEqual(ask)
  expect(asked.body.ticket.status).toBe('needs_you')
  expect((await t.cli('PATCH', '/tickets/PIT-1', { status: 'done' })).status).toBe(400)
  expect((await t.ui('POST', path + '/comments', { body: 'Not now', answerTo: 'old' })).status).toBe(400)
  expect((await t.ui('POST', path + '/comments', { body: 'Today', answerTo: q.eventId })).status).toBe(200)
  const [ticket] = await t.list()
  expect(ticket?.comments?.at(-1)?.replyTo).toBe(q.eventId)
  expect(ticket?.status).toBe('progress')
})
