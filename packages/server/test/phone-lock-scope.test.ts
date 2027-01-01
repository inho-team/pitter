import { WorkflowEngine } from '../src/workflows/engine/engine.js'
import { screen } from './helpers.js'
import { Terminals } from '../src/terminals/terminals.js'
import { UNLOCK_HEADER, type Unlocked, type TeamsSnapshot, type WorkflowsSnapshot } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { LocalSessions } from '../src/agents/local-session.js'
import { connect, pair, start, terminalDevice, setPhoneRestriction } from './external-fixture.js'
import { phoneFetch, ticketUrl } from './socket-ticket.js'

async function lockedPhone() {
  const t = await start()
  const pin = await t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin: '482913' }) })
  expect(pin.ok).toBe(true)
  const ext = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, ext)
  let grant: string | undefined
  const post = (path: string, body = {}, method = 'POST') =>
    phoneFetch(ext + '/api/v1/' + path, {
      method,
      headers: { cookie, ...(grant ? { [UNLOCK_HEADER]: grant } : {}), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  expect(await (await post('hosts/daemon', { name: 'blocked', code: 'invalid' })).json()).toMatchObject({
    code: 'locked',
  })
  const unlock = async () => {
    const u = (await (await post('unlock/pin', { pin: '482913' })).json()) as Unlocked
    grant = u.token
    return u
  }
  return { ...t, ext, cookie, post, unlock }
}

test('a locked phone cannot trigger pickup through ticket creation or reassignment', async () => {
  const t = await lockedPhone()
  const setup = async (path: string, body: object) =>
    (await t.local('/api/v1/' + path, { method: 'POST', body: JSON.stringify(body) })).json()
  const member = ((await setup('members', { name: 'Reviewer', engine: 'claude' })) as TeamsSnapshot).members[0]!
  const team = (
    (await setup('teams', {
      name: 'Review',
      color: 'green',
      autoStartTickets: true,
      pickUp: 'assigned',
      memberIds: [member.id],
    })) as TeamsSnapshot
  ).teams[0]!
  const ticket = { title: 'Test', body: 'Review the change', teamId: team.id }
  const {
    tickets: [{ id }],
  } = (await setup('tickets', ticket)) as { tickets: [{ id: string }] }
  const event = vi.spyOn(WorkflowEngine.prototype, 'onTicket')
  onTestFinished(() => {
    event.mockRestore()
  })
  const assigned = { assigneeId: member.id }
  const patch = (change: object) => t.post('tickets/' + id, change, 'PATCH')
  expect((await patch({ title: 'Edited' })).ok).toBe(true)
  const created = await t.post('tickets', { ...ticket, ...assigned })
  const changed = await patch(assigned)
  const moved = await patch({ status: 'progress' })
  expect(event.mock.calls.map(([ev]) => ev.kind)).toEqual([])
  expect([created.status, changed.status, moved.status]).toEqual([403, 403, 403])
  await t.unlock()
  expect((await t.post('tickets', { ...ticket, ...assigned })).ok).toBe(true)
  expect((await patch(assigned)).ok).toBe(true)
  expect((await patch({ status: 'progress' })).ok).toBe(true)
  expect(event.mock.calls.map(([ev]) => ev.kind)).toEqual(['created', 'assigned', 'assigned', 'status'])
})

test('only an unlocked restricted phone can configure pickup and bot instructions or access', async () => {
  const t = await lockedPhone()
  const setup = async (path: string, body: object) =>
    (await (await t.local('/api/v1/' + path, { method: 'POST', body: JSON.stringify(body) })).json()) as TeamsSnapshot
  const member = (await setup('members', { name: 'Reviewer', engine: 'claude' })).members[0]!
  const team = (await setup('teams', { name: 'Review', color: 'green' })).teams[0]!
  const actions = [
    () => t.post('teams', { name: 'Auto', color: 'green', autoStartTickets: true }),
    () => t.post('teams/' + team.id, { autoStartTickets: true }, 'PATCH'),
    () => t.post('channels', { kind: 'profile', memberId: member.id, access: 'auto', effort: '', limit: 1 }),
    () => t.post('members', { name: 'New', engine: 'claude', instructions: 'Review' }),
    () => t.post('members/' + member.id, { instructions: 'Review' }, 'PATCH'),
    () => t.post('assistant', { instructions: 'Review' }, 'PATCH'),
  ]
  const statuses = async () => {
    const result = []
    for (const action of actions) result.push((await action()).status)
    return result
  }
  expect(await statuses()).toEqual(actions.map(() => 403))
  await t.unlock()
  expect(await statuses()).toEqual(actions.map(() => 200))
})

test('a newly paired phone needs an unlock for manual runs', async () => {
  const { post } = await lockedPhone()
  expect((await post('workflows/example/run')).status).toBe(403)
  expect((await post('workflows/example/dag', { brief: 'Test' })).status).toBe(403)
  expect((await post('runs/example/dag', { action: 'resume' })).status).toBe(403)
  expect((await post('channels', { kind: 'choose', runId: 'r', workflowId: 'w' })).status).toBe(403)
  expect(
    (await post('channels', { kind: 'post', roomId: 'r', id: crypto.randomUUID(), text: '/dag test' })).status,
  ).toBe(403)
  expect((await post('runs/example/cancel')).status).not.toBe(403)
})

test('restricted phones can read but must unlock before editing or sending', async () => {
  const { post, unlock, cookie, ext } = await lockedPhone()
  const paths = [
    'workflows/ensure',
    'workflows/example/on',
    'hosts/example/files/write',
    'tickets/example/start',
    'channels/draft',
    'hosts/example/agent-message',
    'hosts/example/git/discard',
    'hosts/example/files/rename',
    'computer/resume',
  ]
  const message = { kind: 'post', roomId: 'r', id: crypto.randomUUID(), text: 'hello' }
  expect((await post('channels', message)).status).toBe(403)
  for (const path of paths) expect((await post(path)).status, path).toBe(403)
  expect((await phoneFetch(ext + '/api/v1/channels', { headers: { cookie } })).ok).toBe(true)
  expect((await post('hosts/example/files/search')).status).not.toBe(403)
  for (const item of [{ memberId: 'm' }, { workflowId: 'w' }])
    expect((await post('schedule', { item })).status).toBe(403)
  const checkpoints = 'hosts/example/git/checkpoints'
  expect((await post(checkpoints, { action: 'preview' })).status).not.toBe(403)
  expect((await post(checkpoints, { action: 'restore' })).status).toBe(403)
  expect((await post('computer/asks/missing/answer', { allow: false })).status).not.toBe(403)
  await unlock()
  for (const path of paths) expect((await post(path)).status, path).not.toBe(403)
})

test('chat, queue and resume require the sending phone’s current grant on the same socket', async () => {
  const { ext, cookie, unlock } = await lockedPhone()
  const s = await screen(ext, cookie)
  onTestFinished(() => s.ws.close())
  const chat = { type: 'agent.send' as const, hostId: 'host', sessionId: 'session', text: 'hello', reqId: 'send' }
  s.send(chat)
  s.send({ type: 'agent.queue', hostId: 'host', sessionId: 'session', reqId: 'queue', action: { op: 'resume' } })
  s.send({ type: 'terminal.resume', hostId: 'host', terminalId: 'term', reqId: 'resume', action: 'start' })
  s.send({
    type: 'terminal.chat',
    hostId: 'host',
    terminalId: 'term',
    reqId: 'chat',
    action: { kind: 'send', text: 'hello', binding: { sessionId: 's', incarnation: 'i' } },
  })
  await vi.waitFor(() => expect(s.ofType('error').filter((e) => e.code === 'locked')).toHaveLength(4))
  const { token } = await unlock()
  s.ws.send(JSON.stringify({ ...chat, v: 1, reqId: 'unlocked', unlockToken: token }))
  await vi.waitFor(() =>
    expect(s.ofType('error').find((e) => e.reqId === 'unlocked')).toMatchObject({
      code: expect.not.stringMatching(/locked/),
    }),
  )
})

test('only the computer can allow ordinary input without unlocking', async () => {
  const t = await lockedPhone()
  const { server, ext, cookie } = t
  const { token } = await t.unlock()
  const path = await setPhoneRestriction(t, true)
  const again = await t.unlock()
  expect(again.token).not.toBe(token)
  const change = await phoneFetch(ext + path, {
    method: 'PUT',
    headers: { cookie, [UNLOCK_HEADER]: again.token, 'content-type': 'application/json' },
    body: JSON.stringify({ restricted: false }),
  })
  expect(change.ok).toBe(false)
  await setPhoneRestriction(t, false)
  const { id: hostId, daemon } = await terminalDevice(server.url)
  const url = await ticketUrl(ext.replace('http', 'ws') + '/api/v1/ws', { cookie })
  const client = await connect(url, { origin: ext, cookie })
  if (client.status !== 'open') throw new Error('Phone connection failed')
  onTestFinished(() => client.ws.close())
  const data = 'fixture-marker'
  client.ws.send(JSON.stringify({ v: 1, type: 'terminal.input', hostId, terminalId: 'krill:term-1', data }))
  await vi.waitFor(() =>
    expect(daemon.got).toContainEqual(expect.objectContaining({ type: 'input', id: 'term-1', data })),
  )
})

test('a restricted phone needs a live grant to start and resolve a workflow', async () => {
  const submit = vi.spyOn(LocalSessions.prototype, 'submitAutomation')
  onTestFinished(() => {
    submit.mockRestore()
  })
  const { local, post, unlock } = await lockedPhone()
  const setup = (path: string, body: object, method = 'POST') =>
    local('/api/v1/' + path, { method, body: JSON.stringify(body) })
  const teams = (await (await setup('teams', { name: 'Review', color: 'purple' })).json()) as TeamsSnapshot
  const ownerId = teams.teams[0]!.id
  const flow = (await (await setup('workflows/ensure', { scope: 'team', ownerId })).json()) as WorkflowsSnapshot
  const path = 'workflows/' + flow.workflows[0]!.id
  const node = (id: string, kind: string) => ({ id, kind, title: id, sub: '', x: 0, y: 0, config: {} })
  const saved = await setup(
    path,
    {
      name: 'Review',
      nodes: [node('a', 'trigger.manual'), node('h', 'human.check')],
      edges: [{ id: 'e1', from: 'a', to: 'h' }],
    },
    'PUT',
  )
  expect(saved.ok).toBe(true)
  expect((await post(path + '/run')).status).toBe(403)
  await unlock()
  const run = ((await (await post(path + '/run')).json()) as WorkflowsSnapshot).runs[0]!
  expect(run.status).toBe('waiting')
  const decide = 'runs/' + run.id + '/decide'
  await local('/api/v1/admin-lock/pin', {
    method: 'PUT',
    body: JSON.stringify({ currentPin: '482913', pin: '482913' }),
  })
  expect((await post(decide, { option: 'Approve' })).status).toBe(403)
  await unlock()
  expect((await post(decide, { option: 'Invalid' })).status).toBe(400)
  const result = (await (await post(decide, { option: 'Approve' })).json()) as WorkflowsSnapshot
  expect(result.runs[0]).toMatchObject({ id: run.id, status: 'done' })
  expect(submit).not.toHaveBeenCalled()
})

test('paste queued before expiry is dropped even after unlocking again and reconnecting', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
  const t = await lockedPhone()
  const { ext, cookie } = t
  const { id: hostId, daemon } = await terminalDevice(t.server.url)
  const first = await screen(ext, cookie)
  onTestFinished(() => first.ws.close())
  const other = await screen(ext, (await pair(t, ext)).cookie)
  onTestFinished(() => other.ws.close())
  const { token, expiresAt } = await t.unlock()
  const input = {
    type: 'terminal.input' as const,
    hostId,
    terminalId: 'krill:term-1',
    unlockToken: token,
    data: 'marker',
  }
  other.send(input)
  await vi.waitFor(() => expect(other.ofType('error')).toContainEqual(expect.objectContaining({ code: 'locked' })))
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const write = vi.spyOn(Terminals.prototype, 'input').mockImplementationOnce(() => held)
  first.send(input)
  first.send({ ...input, data: '\x1b[200~expired\x1b[201~' })
  first.send({ type: 'connection.probe' })
  await vi.waitFor(() => expect(first.ofType('connection.alive')).toHaveLength(1))
  expect(write).toHaveBeenCalledTimes(1)
  vi.setSystemTime(expiresAt)
  const fresh = await t.unlock()
  release()
  await vi.waitFor(() => expect(first.ofType('error')).toContainEqual(expect.objectContaining({ code: 'locked' })))
  first.ws.close()
  const next = await screen(ext, cookie)
  onTestFinished(() => next.ws.close())
  next.send(input)
  await vi.waitFor(() => expect(next.ofType('error')).toContainEqual(expect.objectContaining({ code: 'locked' })))
  next.send({ ...input, unlockToken: fresh.token, data: 'retried' })
  await vi.waitFor(() =>
    expect(daemon.got.filter((m) => m.type === 'input')).toEqual([expect.objectContaining({ data: 'retried' })]),
  )
  const [{ id }] = (await (await t.local('/api/v1/devices')).json()) as [{ id: string }]
  await t.local('/api/v1/devices/' + id, { method: 'DELETE' })
  await vi.waitFor(() => expect(next.ws.readyState).toBe(next.ws.CLOSED))
  expect((await t.post('workflows/example/run')).status).toBe(401)
})
