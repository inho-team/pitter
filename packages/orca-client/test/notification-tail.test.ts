import { expect, test, vi } from 'vitest'
const calls: unknown[] = []
let reply: unknown
vi.mock('../src/rpc.js', () => ({
  callOrcaRaw: async (_: unknown, method: string, params: unknown) => {
    calls.push({ method, params })
    return { ok: true, result: reply }
  },
}))

test('notification lookup reads only the bounded tail for the intended session', async () => {
  const { notificationTail } = await import('../src/notification-tail.js')
  reply = {
    page: {
      sessionId: 's',
      items: [
        {
          itemId: 'm',
          turnScope: { kind: 'turn', turnItemId: 't' },
          body: { kind: 'message', role: 'assistant', text: 'Ready' },
        },
      ],
    },
  }
  expect(await notificationTail({}, 's')).toMatchObject([{ id: 'm', turnId: 't' }])
  expect(calls).toEqual([{ method: 'agentSession.history', params: { sessionId: 's', direction: 'tail', limit: 16 } }])
  expect(await notificationTail({}, 'different')).toEqual([])
})

test('archive reads the tail without subscribing and rejects another session', async () => {
  calls.length = 0
  const { archivePage } = await import('../src/agent-stream.js')
  reply = { ok: true, providerSession: { id: 'p1' }, page: { sessionId: 's', items: [], hasOlder: false } }
  await expect(archivePage({}, 's')).resolves.toMatchObject({ items: [], providerId: 'p1', incomplete: false })
  expect(calls).toEqual([{ method: 'agentSession.history', params: { direction: 'tail', sessionId: 's', limit: 200 } }])
  await expect(archivePage({}, 'other')).rejects.toThrow()
})

test('archives generated image references from both tail and older pages without exposing paths', async () => {
  const { archivePage } = await import('../src/agent-stream.js')
  const { imagePath } = await import('../src/chat-image.js')
  const path = '/private/agent-session-attachments/s/generated.png'
  const blocks = [{ type: 'text', text: 'Generated' }, { type: 'image-ref', path }, { type: 'image-ref' }]
  const items = [{ itemId: 'answer', sequence: 1, body: { kind: 'message', role: 'assistant', blocks } }]
  reply = {
    providerSession: { id: 'p1' },
    page: { sessionId: 's', items, hasOlder: false, epoch: 'a', direction: 'before' },
  }
  for (const cursor of [undefined, { epoch: 'a', sequence: 2 }]) {
    const page = await archivePage({}, 's', cursor)
    expect(page.items[0]).toMatchObject({ id: 'answer', images: 2 })
    expect(imagePath(page.items[0], 0)).toBe(path)
    expect(imagePath(page.items[0], 1)).toBe('')
    expect(JSON.stringify(page)).not.toContain(path)
  }
})
