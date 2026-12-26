import { expect, test, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Attention } from '../src/remote/attention.js'
import { openStore } from '../src/storage/store.js'
import { screen, startTestServer } from './helpers.js'

test('mutes persist by host and scope and expire on the hour', () => {
  const store = openStore(mkdtempSync(join(tmpdir(), 'attention-')))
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
  const t = await startTestServer()
  try {
    const res = await fetch(t.server.url + '/api/v1/hosts', {
      method: 'POST',
      headers: { ...t.auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
    })
    const { id: hostId } = (await res.json()) as { id: string }
    const a = await screen(t.server.url)
    const b = await screen(t.server.url)
    await vi.waitFor(() => expect(t.fake.statusSubs.length).toBeGreaterThan(0))
    const session = { hostId, sessionId: 's1', worktreeId: 'wt-1', agent: 'claude', title: 'x', updatedAt: 1 }
    const sink = t.fake.statusSubs[0]!.sink
    sink.onSnapshot([{ ...session, status: 'working' }])
    sink.onStatus({ ...session, status: 'idle', updatedAt: 2 })
    await vi.waitFor(() => expect(a.ofType('agents.changed').at(-1)?.sessions[0]?.unread).toBe(true))
    a.send({ type: 'screen.viewing', hostId, sessionId: 's1', on: true })
    for (const client of [a, b]) {
      await vi.waitFor(() => expect(client.ofType('agents.changed').at(-1)?.sessions[0]?.seenAt).toBeDefined())
      expect(client.ofType('agents.changed').at(-1)?.sessions[0]?.unread).toBeUndefined()
      client.ws.close()
    }
  } finally {
    await t.server.close()
  }
})
