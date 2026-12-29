import { expect, test, vi } from 'vitest'
import { workflowServer } from './local-workflow-fixture.js'
import { screen } from './helpers.js'

test('the assistant rejects permission escalation and recalls only relevant facts in its own chat', async () => {
  const t = await workflowServer(false, 1, true)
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
    const { hostId } = t
    expect((await post('assistant/personal', { op: 'remember', text: 'Atlas is blue' })).status).toBe(200)
    const main = { type: 'agent.assistant' as const, hostId, text: 'Hello' }
    client.send({ ...main, reqId: 'unsafe', permissionMode: 'full-access' })
    await until('error', 'unsafe')
    expect(t.turns).toHaveLength(0)
    client.send({ ...main, reqId: 'start' })
    await until('agent.created', 'start')
    const sessionId = client.ofType('agent.created')[0]!.sessionId
    client.send({ type: 'agent.setOption', hostId, sessionId, reqId: 'escalate', key: 'permissionMode', value: 'auto' })
    await until('error', 'escalate')
    client.send({ type: 'agent.send', hostId, sessionId, reqId: 'recall', text: 'Atlas?' })
    await until('agent.done', 'recall')
    client.send({
      type: 'agent.create',
      hostId,
      worktreeId: t.worktreeId,
      agent: 'codex',
      text: 'Hello',
      reqId: 'other',
    })
    await until('agent.created', 'other')
    const other = client.ofType('agent.created')[1]!.sessionId
    client.send({ type: 'agent.send', hostId, sessionId: other, reqId: 'ordinary', text: 'Atlas?' })
    await until('agent.done', 'ordinary')
    await vi.waitFor(() => expect(t.turns).toHaveLength(4))
    expect(t.turns.filter((x) => x.sessionId === sessionId).at(-1)?.text).toContain('Atlas is blue')
    expect(t.turns.filter((x) => x.sessionId === other).at(-1)?.text).toBe('Atlas?')
  } finally {
    client.ws.close()
    await t.server.close()
  }
})

test('DM commands reach the next main turn and approved summaries reach related DMs only', async () => {
  const t = await workflowServer(false, 1, true)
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
    const { hostId } = t
    const { members } = (await post('members', { name: 'Example', engine: 'codex' })) as {
      members: { id: string; name: string }[]
    }
    const roomId = 'dm:' + members.find((m) => m.name === 'Example')!.id
    const dm = (text: string) =>
      post('channels', {
        kind: 'post',
        id: crypto.randomUUID(),
        roomId,
        dmRef: { hostId, worktreeId: t.worktreeId },
        text,
      })
    client.send({ type: 'agent.assistant', hostId, text: 'Hello', reqId: 'start' })
    await vi.waitFor(() => expect(client.ofType('agent.created')).toHaveLength(1))
    await dm('remember: Atlas violet')
    const sessionId = client.ofType('agent.created')[0]!.sessionId
    client.send({ type: 'agent.send', hostId, sessionId, reqId: 'ask', text: 'Atlas?' })
    await vi.waitFor(() => expect(client.ofType('agent.done')).toHaveLength(1))
    await vi.waitFor(() => expect(t.turns.findLast((x) => x.sessionId === sessionId)?.text).toContain('Atlas violet'))
    await post('assistant/new', { summary: { hostId, sessionId, text: 'Orchid next step' } })
    await dm('Orchid?')
    await dm('Unrelated?')
    await vi.waitFor(() => expect(t.turns.filter((x) => x.sessionId !== sessionId)).toHaveLength(2), { timeout: 4000 })
    const prompts = t.turns.filter((x) => x.sessionId !== sessionId).map((x) => x.text)
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).toContain('Orchid next step')
    expect(prompts[1]).not.toContain('Orchid next step')
  } finally {
    client.ws.close()
    await t.server.close()
  }
})
