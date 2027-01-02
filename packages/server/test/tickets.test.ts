import { socketViewer, snapshotEncoder } from '../src/app/socket-output.js'
import { SLOW_VIEWER_BYTES } from '../src/terminals/terminal-relay.js'
import { ticketUrl } from './socket-ticket.js'
import type { ServerMessage, TeamsSnapshot, TicketsSnapshot } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { workflowServer } from './local-workflow-fixture.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig() {
  const t = await workflowServer(true)
  close = t.server.close
  const req = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${t.server.url}${path}`, {
      method,
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json()) as TicketsSnapshot & TeamsSnapshot & { code?: string } }
  }
  return { ...t, req }
}

test('tickets get rising numbers that are never reused, defaults and patch', async () => {
  const t = await rig()
  expect((await t.req('GET', '/api/v1/tickets')).body).toEqual({ tickets: [] })
  await t.req('POST', '/api/v1/tickets', { title: 'First' })
  const two = (await t.req('POST', '/api/v1/tickets', { title: 'Second', tag: 'GUI', status: 'progress' })).body
  expect(two.tickets.map((x) => [x.number, x.title, x.status, x.tag, x.assigneeId])).toEqual([
    [1, 'First', 'todo', '', null],
    [2, 'Second', 'progress', 'GUI', null],
  ])
  await t.req('DELETE', `/api/v1/tickets/${two.tickets[1]!.id}`)
  const three = (await t.req('POST', '/api/v1/tickets', { title: 'Third' })).body
  expect(three.tickets.map((x) => x.number)).toEqual([1, 3])
  const id = three.tickets[0]!.id
  const patched = (await t.req('PATCH', `/api/v1/tickets/${id}`, { status: 'review', order: -1, link: 'PR #52' })).body
  expect(patched.tickets.find((x) => x.id === id)).toMatchObject({ status: 'review', order: -1, link: 'PR #52' })
})

test('assignee must be a member; deleting the member unassigns its tickets', async () => {
  const t = await rig()
  expect((await t.req('POST', '/api/v1/tickets', { title: 'A', assigneeId: 'nobody' })).status).toBe(400)
  const m = (await t.req('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude' })).body.members[0]!
  const id = (await t.req('POST', '/api/v1/tickets', { title: 'A', assigneeId: m.id })).body.tickets[0]!.id
  await t.req('DELETE', `/api/v1/members/${m.id}`)
  expect((await t.req('GET', '/api/v1/tickets')).body.tickets[0]).toMatchObject({ id, assigneeId: null })
})

test('bad input is 400 and unknown ids are 404', async () => {
  const t = await rig()
  expect((await t.req('POST', '/api/v1/tickets', { title: '' })).status).toBe(400)
  expect((await t.req('POST', '/api/v1/tickets', { title: 'a', number: 9 })).status).toBe(400)
  const r = await t.req('PATCH', '/api/v1/tickets/nope', { status: 'done' })
  expect([r.status, r.body.code]).toEqual([404, 'not_found'])
  expect((await t.req('DELETE', '/api/v1/tickets/nope')).status).toBe(404)
})

test('screens get a snapshot on connect and every change', async () => {
  const t = await rig()
  await t.req('POST', '/api/v1/tickets', { title: 'A' })
  const ws = new WebSocket(await ticketUrl(`${t.server.url.replace('http', 'ws')}/api/v1/ws`), {
    headers: { origin: t.server.url },
  })
  const got: ServerMessage[] = []
  ws.on('message', (x) => got.push(JSON.parse(String(x)) as ServerMessage))
  await new Promise((r) => ws.once('open', r))
  const wait = async (n: number) => {
    for (let i = 0; i < 100 && got.filter((x) => x.type === 'tickets.changed').length < n; i++)
      await new Promise((r) => setTimeout(r, 10))
  }
  await wait(1)
  await t.req('POST', '/api/v1/tickets', { title: 'B' })
  await wait(2)
  const all = got.filter((x) => x.type === 'tickets.changed')
  expect(all.map((x) => 'tickets' in x && x.tickets.map((y) => y.title))).toEqual([['A'], ['A', 'B']])
  ws.close()
})

test('two connected screens receive inline changes with their original room and a reconnect gets the latest values', async () => {
  const t = await rig()
  const member = (await t.req('POST', '/api/v1/members', { name: 'Seoha', engine: 'claude' })).body.members[0]!
  const roomId = 'dm:' + member.id
  const { id } = (await t.req('POST', '/api/v1/tickets', { title: 'Follow up', roomId, source: 'channel' })).body
    .tickets[0]!
  const sockets: WebSocket[] = []
  async function screen() {
    const ws = new WebSocket(await ticketUrl(t.server.url.replace('http', 'ws') + '/api/v1/ws'), {
      headers: { origin: t.server.url },
    })
    sockets.push(ws)
    let latest: TicketsSnapshot['tickets'][number] | undefined
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as ServerMessage
      if (m.type === 'tickets.changed') latest = m.tickets.find((k) => k.id === id)
    })
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    })
    return { ws, read: () => latest }
  }
  try {
    const first = await screen()
    const second = await screen()
    const read = () => [first.read(), second.read()]
    const before = { roomId, status: 'todo', assigneeId: null }
    await expect.poll(read).toMatchObject([before, before])
    const patch = { status: 'progress', assigneeId: member.id }
    expect((await t.req('PATCH', '/api/v1/tickets/' + id, patch)).status).toBe(200)
    const after = { roomId, ...patch }
    await expect.poll(read).toMatchObject([after, after])
    second.ws.close()
    const reconnected = await screen()
    await expect.poll(reconnected.read).toMatchObject(after)
  } finally {
    for (const ws of sockets) ws.close()
  }
})

test('changing only the status puts the ticket at the bottom of its new column', async () => {
  const t = await rig()
  await t.req('POST', '/api/v1/tickets', { title: 'A', status: 'done' })
  await t.req('POST', '/api/v1/tickets', { title: 'B', status: 'done' })
  const c = (await t.req('POST', '/api/v1/tickets', { title: 'C' })).body.tickets[2]!
  const moved = (await t.req('PATCH', `/api/v1/tickets/${c.id}`, { status: 'done' })).body.tickets
  const done = moved.filter((x) => x.status === 'done').sort((a, b) => a.order - b.order)
  expect(done.map((x) => x.title)).toEqual(['A', 'B', 'C'])
})

test('preserves issue identity across duplicate imports and PR updates', async () => {
  const t = await rig()
  const issue = 'https://github.com/example/project/issues/12'
  const post = (url: string) => t.req('POST', '/api/v1/tickets', { title: 'Issue', issue: url })
  expect((await post(issue + '?other')).status).toBe(400)
  const imported = await post(issue)
  expect(imported.status).toBe(200)
  const first = imported.body.tickets[0]!
  const path = '/api/v1/tickets/' + first.id
  await t.req('PATCH', path, { link: 'PR #8', status: 'review' })
  expect((await post(issue)).body.tickets).toMatchObject([{ issue, link: 'PR #8', status: 'review' }])
  expect((await t.req('PATCH', path, { issue: issue + '1' })).status).toBe(400)
})

test('ticket origin survives edits and combined filters never narrow the stored snapshot', async () => {
  const { req } = await rig()
  const base = '/api/v1/tickets'
  await req('POST', base, { title: 'Legacy' })
  const context = { roomId: 'dm:bot', teamId: 'team', source: 'channel' }
  const created = await req('POST', base, { title: 'Message', ...context })
  expect(created.status).toBe(200)
  const id = created.body.tickets[1]!.id
  await req('PATCH', base + '/' + id, { status: 'review' })
  const list = async (query: string) => (await req('GET', base + query)).body.tickets
  expect(await list('?roomId=dm%3Abot&teamId=team&status=review')).toEqual([
    expect.objectContaining({ id, ...context }),
  ])
  for (const filter of ['?roomId=other', '?teamId=other', '?status=done']) expect(await list(filter)).toEqual([])
  expect((await req('GET', base + '?status=bad')).status).toBe(400)
  expect(await list('')).toHaveLength(2)
})

test.each(['assigned', 'label'] as const)('an opted-in team picks up a %s ticket once', async (pickUp) => {
  const t = await rig()
  const { hostId } = t
  const member = (await t.req('POST', '/api/v1/members', { name: 'Min', engine: 'claude' })).body.members[0]!
  const team = (
    await t.req('POST', '/api/v1/teams', {
      name: 'Rel',
      color: 'purple',
      memberIds: [member.id],
      leadId: member.id,
      pickUp,
      autoStartTickets: true,
      defaultSpace: { hostId, worktreeId: t.worktreeId },
    })
  ).body.teams[0]!
  expect(team.autoStartTickets).toBe(true)
  const input = pickUp === 'label' ? { tag: 'Rel' } : { assigneeId: member.id }
  await t.req('POST', '/api/v1/tickets', { title: 'Fix login', ...input })
  await expect
    .poll(async () => (await t.req('GET', '/api/v1/tickets')).body.tickets[0])
    .toMatchObject({ status: 'progress', session: { hostId, worktreeId: t.worktreeId } })
  await expect.poll(() => t.turns.length).toBe(1)
  expect(t.ensure.mock.calls[0]?.[0]).toMatchObject({
    agent: 'claude',
    permissionMode: 'ask',
    worktreeId: t.worktreeId,
  })
  expect(t.turns[0]).toMatchObject({ cwd: t.roots[0]!.path, text: expect.stringContaining('PIT-1 · Fix login') })
})

test('ticket activity follows an exclusive cursor, with validated input and ticket lookup', async () => {
  const { req } = await rig()
  const ticket = (await req('POST', '/api/v1/tickets', { title: 'Example' })).body.tickets[0]!
  const path = '/api/v1/tickets/' + ticket.id
  await req('POST', path + '/comments', { body: '<b>hello</b>' })
  const page = await req('GET', path + '/events?after=e' + ticket.lastEventId)
  expect(page.status).toBe(200)
  expect(page.body).toMatchObject({
    hasMore: false,
    events: [{ kind: 'commented', actor: { kind: 'user' }, data: { body: '<b>hello</b>' } }],
  })
  for (const bad of ['-1', '1.5', 'e', '9007199254740992']) {
    expect((await req('GET', path + '/events?after=' + bad)).status).toBe(400)
  }
  expect((await req('GET', '/api/v1/tickets/missing/events')).status).toBe(404)
})

test('delta screens receive one baseline per connection and omit unchanged ticket bodies', async () => {
  const t = await rig()
  const original = 'unchanged'.repeat(800)
  await t.req('POST', '/api/v1/tickets', { title: 'A', body: original })
  const connect = async () => {
    const ws = new WebSocket(await ticketUrl(t.server.url.replace('http', 'ws') + '/api/v1/ws?delta=1'), {
      headers: { origin: t.server.url },
    })
    const list: string[] = []
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw))
      if (msg.type === 'tickets.changed' || msg.stream === 'tickets.changed') list.push(String(raw))
    })
    await new Promise((r) => ws.once('open', r))
    return { ws, list }
  }
  const { ws, list } = await connect()
  try {
    await t.req('POST', '/api/v1/tickets', { title: 'B' })
    for (let i = 0; i < 100 && list.length < 2; i++) await new Promise((r) => setTimeout(r, 10))
    expect(list[0]).toContain(original)
    expect(JSON.parse(list[1]!)).toMatchObject({ type: 'snapshot.delta', version: 1, stream: 'tickets.changed' })
    expect(list[1]).not.toContain(original)
    expect(list[1]!.length).toBeLessThan(list[0]!.length / 4)
  } finally {
    ws.close()
  }
  const again = await connect()
  try {
    for (let i = 0; i < 100 && !again.list.length; i++) await new Promise((r) => setTimeout(r, 10))
    expect(JSON.parse(again.list[0]!).tickets.map((ticket: { title: string }) => ticket.title)).toEqual(['A', 'B'])
  } finally {
    again.ws.close()
  }
})

test('slow general viewers disconnect once, leaving terminal recovery to the relay', () => {
  let sent = 0,
    closed = 0
  const ws = {
    send() {
      sent++
    },
    terminate() {
      closed++
    },
    bufferedAmount: SLOW_VIEWER_BYTES + 1,
  }
  const viewer = socketViewer(ws, () => true, true)
  viewer.send({ v: 1, type: 'terminal.ended', reason: 'slow-client', hostId: 'h', terminalId: 't' })
  expect(sent).toBe(1)
  viewer.send({ v: 1, type: 'notes.changed', notes: [] })
  ws.bufferedAmount = 0
  viewer.send({ v: 1, type: 'notes.changed', notes: [] })
  expect(closed).toBe(1)
  expect(sent).toBe(1)
  socketViewer(ws, () => true, false).send({ v: 1, type: 'notes.changed', notes: [] })
  expect(sent).toBe(2)
})
test('notes and workflows use independent baselines', () => {
  const encode = snapshotEncoder()
  const notes = { v: 1 as const, type: 'notes.changed' as const, notes: [] }
  const flows = { v: 1 as const, type: 'workflows.changed' as const, workflows: [], runs: [] }
  expect(encode(notes)).toEqual(notes)
  expect(encode(flows)).toEqual(flows)
  expect(encode(flows)).toMatchObject({ version: 1, stream: flows.type })
  expect(encode(notes)).toMatchObject({ version: 1, stream: notes.type })
})
