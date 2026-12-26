import { expect, test, vi } from 'vitest'
import { screen, startTestServer } from './helpers.js'

test('the assistant rejects permission escalation and recalls only relevant facts in its own chat', async () => {
  const t = await startTestServer()
  const client = await screen(t.server.url)
  const until = (type: 'error' | 'agent.done' | 'agent.created', reqId: string) =>
    vi.waitFor(() => expect(client.ofType(type)).toContainEqual(expect.objectContaining({ reqId })))
  try {
    const post = (path: string, body: object) =>
      fetch(t.server.url + '/api/v1/' + path, {
        method: 'POST',
        headers: { ...t.auth, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const { id: hostId } = (await (await post('hosts/local', { name: 'local' })).json()) as { id: string }
    expect((await post('assistant/personal', { op: 'remember', text: 'Atlas is blue' })).status).toBe(200)
    const main = { type: 'agent.assistant' as const, hostId, text: 'Hello' }
    client.send({ ...main, reqId: 'unsafe', permissionMode: 'full-access' })
    await until('error', 'unsafe')
    expect(t.fake.agentCalls.some((c) => c.method === 'create')).toBe(false)
    client.send({ ...main, reqId: 'start' })
    await until('agent.created', 'start')
    const sessionId = 'sess-new'
    client.send({ type: 'agent.setOption', hostId, sessionId, reqId: 'escalate', key: 'permissionMode', value: 'auto' })
    await until('error', 'escalate')
    client.send({ type: 'agent.send', hostId, sessionId, reqId: 'recall', text: 'Atlas?' })
    await until('agent.done', 'recall')
    client.send({ type: 'agent.send', hostId, sessionId: 'elsewhere', reqId: 'ordinary', text: 'Atlas?' })
    await until('agent.done', 'ordinary')
    const sent = t.fake.agentCalls.filter((c) => c.method === 'send')
    expect(sent[0]?.args[2]).toContain('Atlas is blue')
    expect(sent[1]?.args[2]).toBe('Atlas?')
  } finally {
    client.ws.close()
    await t.server.close()
  }
})
