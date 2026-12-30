import { expect, test, vi } from 'vitest'
import { Attention } from '../src/remote/attention.js'
import { openStore } from '../src/storage/store.js'
import { localProfile, workflowServer } from './local-workflow-fixture.js'
import { screen } from './helpers.js'

test('mutes persist by host and scope and expire on the hour', () => {
  const store = openStore(localProfile())
  let now = 1000
  const a = new Attention(() => now, store)
  const ref = { hostId: 'h', sessionId: 's' }
  a.mute('h', 'session', 's', 'hour')
  a.mute('h', 'worktree', 'w', 'always')
  const b = new Attention(() => now, store)
  expect(b.muted(ref)).toBe(true)
  expect(b.muted({ ...ref, hostId: 'other' }, 'w')).toBe(false)
  now += 3600000
  expect(b.muted(ref)).toBe(false)
  expect(b.muted(ref, 'w')).toBe(true)
  b.mute('h', 'worktree', 'w', 'off')
  expect(new Attention(() => now, store).muted(ref, 'w')).toBe(false)
  store.close()
})

test('viewing marks a completed session read on every connected screen', async () => {
  const t = await workflowServer(true)
  const { hostId, worktreeId } = t
  try {
    const a = await screen(t.server.url)
    const b = await screen(t.server.url)
    a.send({ type: 'agent.create', reqId: 'open', hostId, worktreeId, agent: 'claude', text: 'Review' })
    await vi.waitFor(() => expect(a.ofType('agent.created')).toHaveLength(1))
    const { sessionId } = a.ofType('agent.created')[0]!
    t.finish()
    await vi.waitFor(() => expect(a.ofType('agents.changed').at(-1)?.sessions[0]?.unread).toBe(true))
    a.send({ type: 'screen.viewing', hostId, sessionId, on: true })
    for (const client of [a, b]) {
      await vi.waitFor(() => expect(client.ofType('agents.changed').at(-1)?.sessions[0]?.seenAt).toBeDefined())
      expect(client.ofType('agents.changed').at(-1)?.sessions[0]?.unread).toBeUndefined()
      client.ws.close()
    }
  } finally {
    await t.server.close()
  }
})
