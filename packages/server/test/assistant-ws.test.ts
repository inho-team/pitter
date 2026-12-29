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
    t.fake.statusSubs[0]!.sink.onSnapshot([
      {
        hostId,
        sessionId: 'elsewhere',
        worktreeId: 'wt-1',
        agent: 'codex',
        title: 'chat',
        status: 'idle',
        updatedAt: 1,
      },
    ])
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

test('DM commands reach the next main turn and approved summaries reach related DMs only', async () => {
  const prompts: string[] = []
  const t = await startTestServer({
    // Both messages use the same worktree. An unconfirmed turn keeps its lease.
    waitForAgent: async () => ({ status: 'done', outcome: 'success', shared: false }),
    sendToAgent: async (_c, a) => {
      prompts.push(a.text)
      return { sessionId: a.id, delivery: 'submitted' }
    },
  })
  const client = await screen(t.server.url)
  try {
    const post = async (path: string, body: object) => {
      const r = await fetch(t.server.url + '/api/v1/' + path, {
        method: 'POST',
        headers: { ...t.auth, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      expect(r.status).toBe(200)
      return r.json()
    }
    const { id: hostId } = (await post('hosts/local', { name: 'local' })) as { id: string }
    const { members } = (await post('members', { name: 'Example', engine: 'codex' })) as {
      members: { id: string; name: string }[]
    }
    const roomId = 'dm:' + members.find((m) => m.name === 'Example')!.id
    const dm = (text: string) =>
      post('channels', {
        kind: 'post',
        id: crypto.randomUUID(),
        roomId,
        dmRef: { hostId, worktreeId: 'example' },
        text,
      })
    client.send({ type: 'agent.assistant', hostId, text: 'Hello', reqId: 'start' })
    await vi.waitFor(() => expect(client.ofType('agent.created')).toHaveLength(1))
    await dm('remember: Atlas violet')
    const sessionId = 'sess-new'
    client.send({ type: 'agent.send', hostId, sessionId, reqId: 'ask', text: 'Atlas?' })
    await vi.waitFor(() => expect(client.ofType('agent.done')).toHaveLength(1))
    expect(t.fake.agentCalls.find((c) => c.method === 'send')?.args[2]).toContain('Atlas violet')
    await post('assistant/new', { summary: { hostId, sessionId, text: 'Orchid next step' } })
    await dm('Orchid?')
    await dm('Unrelated?')
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).toContain('Orchid next step')
    expect(prompts[1]).not.toContain('Orchid next step')
  } finally {
    client.ws.close()
    await t.server.close()
  }
})
