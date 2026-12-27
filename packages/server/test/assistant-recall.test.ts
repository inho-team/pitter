import { expect, test, vi } from 'vitest'
import { memoryCommand, type PersonalState } from '@pitter/protocol'
import { screen, startTestServer } from './helpers.js'

test('Korean nouns ending like particles survive renewal, settings edits and deletion', async () => {
  const prompts: string[] = []
  const t = await startTestServer({
    createAgentSession: async (_conn, args) => {
      expect(args.permissionMode).toBe('ask')
      prompts.push(args.text)
      return { sessionId: 'main-' + prompts.length, fence: 1 }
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
    const ask = async (text: string) => {
      const reqId = crypto.randomUUID()
      client.send({ type: 'agent.assistant', hostId, text, reqId })
      await vi.waitFor(() => expect(client.ofType('agent.created')).toContainEqual(expect.objectContaining({ reqId })))
      return prompts.at(-1)!
    }
    await ask('Hello')
    const personal = (change: object) => post('assistant/personal', change) as Promise<PersonalState>
    const { facts } = await personal(memoryCommand('기억해: 사과는 빨강')!)
    const id = facts[0]!.id
    expect(facts[0]).toMatchObject({ source: 'chat', at: expect.any(Number), originSession: { sessionId: 'main-1' } })
    await personal({ op: 'save', text: '사과는 비공개', private: true })
    await personal({ op: 'save', text: '나는 여행 중', private: false })
    await post('assistant/new', {})
    expect(await ask('나는 누구?')).not.toContain('[Pitter memory JSON]')
    await post('assistant/new', {})
    const first = await ask('사과 색상?')
    expect(first).toContain('사과는 빨강')
    expect(first).not.toContain('비공개')
    const edited = await personal({ op: 'save', id, text: '사과 초록', private: false })
    expect(edited.facts[0]).toMatchObject({ source: 'settings', confirmed: true })
    await post('assistant/new', {})
    const second = await ask('사과의 색상?')
    expect(second).toContain('사과 초록')
    expect(second).not.toContain('빨강')
    await post('assistant/new', {})
    expect(await ask('사과?')).toContain('사과 초록')
    await personal({ op: 'delete', id })
    await post('assistant/new', {})
    expect(await ask('사과의 색상?')).not.toContain('[Pitter memory JSON]')
  } finally {
    client.ws.close()
    await t.server.close()
  }
})
