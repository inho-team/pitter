import type { TeamsSnapshot, WorkflowsSnapshot } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { LocalSessions } from '../src/agents/local-session.js'
import { connect, pair, start, terminalDevice } from './external-fixture.js'
import { phoneFetch, ticketUrl } from './socket-ticket.js'

async function lockedPhone() {
  const t = await start()
  const pin = await t.local('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin: '482913' }) })
  expect(pin.ok).toBe(true)
  const ext = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, ext)
  const post = (path: string, body = {}) =>
    phoneFetch(ext + '/api/v1/' + path, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  expect(await (await post('hosts/daemon', { name: 'blocked', code: 'invalid' })).json()).toMatchObject({
    code: 'locked',
  })
  return { ...t, ext, cookie, post }
}

test('a locked phone can send ordinary input to the fake host', async () => {
  const { server, ext, cookie } = await lockedPhone()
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

test('a locked phone can start and resolve a human-only workflow without an approval token', async () => {
  const submit = vi.spyOn(LocalSessions.prototype, 'submitAutomation')
  onTestFinished(() => {
    submit.mockRestore()
  })
  const { local, post } = await lockedPhone()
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
  const run = ((await (await post(path + '/run')).json()) as WorkflowsSnapshot).runs[0]!
  expect(run.status).toBe('waiting')
  const decide = 'runs/' + run.id + '/decide'
  expect((await post(decide, { option: 'Invalid' })).status).toBe(400)
  const result = (await (await post(decide, { option: 'Approve' })).json()) as WorkflowsSnapshot
  expect(result.runs[0]).toMatchObject({ id: run.id, status: 'done' })
  expect(submit).not.toHaveBeenCalled()
})
