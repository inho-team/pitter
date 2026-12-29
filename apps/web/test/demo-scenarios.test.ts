import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ServerMessage } from '@pitter/protocol'
import { scenarios } from '../src/demo/scenarios.js'
import { mockChat } from '../src/api/mock-chat.js'
import { createMockClient } from '../src/api/mock.js'

const ref = { v: 1, hostId: 'mac', sessionId: 'a1', reqId: 'example' } as const
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})
function open(key: string) {
  const scene = scenarios.find((s) => s.key === key)!
  const client = createMockClient(scene.viewport === 'mobile', mockChat(scene.query.chat!, 'en'))
  const events: ServerMessage[] = []
  client.onMessage((m) => events.push(m))
  const updates = () => {
    vi.advanceTimersByTime(1)
    return events.filter((m) => m.type === 'agent.items')
  }
  client.send({ ...ref, type: 'agent.attach' })
  vi.advanceTimersByTime(1)
  return { client, updates, snapshot: events.find((m) => m.type === 'agent.snapshot') }
}

test('the catalog resolves to bilingual fixtures without shadowing normal mock chats', () => {
  expect(new Set(scenarios.map((s) => s.key)).size).toBe(scenarios.length)
  for (const s of scenarios) {
    for (const lang of ['ko', 'en'] as const) {
      expect([s.title, s.description, s.group].every((c) => c[lang].trim())).toBe(true)
      if (['onboarding', 'offline'].includes(s.key)) continue
      expect(mockChat(s.query.chat!, lang)?.demo).toEqual({ key: s.key, lang })
      if (s.key !== 'empty-list') expect(s.query).toMatchObject({ sessionHost: 'mac', session: 'a1' })
    }
  }
  expect(mockChat('approval')?.demo).toBeUndefined()
})

test('approval produces two edits and a result only once and a new visit starts fresh', () => {
  const { client, updates, snapshot } = open('tour')
  expect(snapshot?.items.at(-1)?.approval?.state).toBe('pending')
  const approve = { ...ref, type: 'agent.approve', itemId: 'review', revision: 1, optionId: 'yes' } as const
  client.send(approve)
  client.send(approve)
  expect(updates()).toHaveLength(1)
  expect(updates()[0]?.items.map((i) => i.kind)).toEqual(['approval', 'diff', 'diff', 'assistant'])
  expect(open('tour').snapshot?.items.at(-1)?.approval?.state).toBe('pending')
})

test('declining opens a free response, then records it without editing', () => {
  const { client, updates } = open('reject')
  client.send({ ...ref, type: 'agent.approve', itemId: 'review', revision: 1, optionId: 'no' })
  expect(updates().at(-1)?.items.at(-1)?.ask?.questions[0]?.free?.allowEmpty).toBe(false)
  const answers = [{ questionId: 'instead', optionIds: [], other: 'Draft only' }]
  client.send({ ...ref, type: 'agent.answer', itemId: 'choices', revision: 1, answers })
  expect(updates().at(-1)?.items[0]?.ask).toMatchObject({ state: 'resolved', answers })
  expect(
    updates()
      .flatMap((e) => e.items)
      .some((i) => i.kind === 'diff'),
  ).toBe(false)
  expect(open('questions').snapshot?.items.at(-1)?.ask?.questions).toHaveLength(2)
})

test('stream revisions end with a table and code, and stop cancels pending chunks', () => {
  const { updates } = open('stream')
  vi.advanceTimersByTime(15000)
  const end = updates().at(-1)!
  expect(end.working).toBe(false)
  expect(end.items[0]?.text).toContain('|---')
  expect(end.items[0]?.text).toContain('~~~ts')
  const mobile = open('stream-mobile')
  mobile.client.send({ ...ref, type: 'agent.stop' })
  const count = mobile.updates().length
  vi.advanceTimersByTime(15000)
  expect(mobile.updates()).toHaveLength(count)
  expect(mobile.updates().at(-1)?.working).toBe(false)
})

test('edit, reorder and interrupt preserve the queue', () => {
  const { client, updates } = open('interrupt')
  client.send({ ...ref, type: 'agent.queue', action: { op: 'edit', messageId: 'm3', version: 'm3-1', text: 'First' } })
  client.send({ ...ref, type: 'agent.queue', action: { op: 'move', messageId: 'm3', anchorId: 'm1', side: 'before' } })
  client.send({ ...ref, type: 'agent.stop' })
  expect(updates().at(-1)?.queue?.messages[0]?.text).toBe('First')
  expect(updates().at(-1)?.queue?.paused).toBe(true)
})

test('loading waits for a snapshot, empty chat arrives, and disconnection reaches the store', async () => {
  expect(open('loading').snapshot).toBeUndefined()
  expect(open('empty').snapshot?.items).toEqual([])
  expect((await open('empty-list').client.teams.list()).teams).toEqual([])
  const disconnected = vi.fn()
  open('reconnecting').client.onDisconnect!(disconnected)
  vi.advanceTimersByTime(1000)
  expect(disconnected).toHaveBeenCalledOnce()
})
