import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ServerMessage } from '@pitter/protocol'
import { mockTickets } from '../src/api/mock/teams.js'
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
function open(key: string, lang: 'en' | 'ko' = 'en') {
  const scene = scenarios.find((s) => s.key === key)!
  const client = createMockClient(scene.viewport === 'mobile', mockChat(scene.query.chat!, lang))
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

test('Korean demo sessions have their own work and translated approval choices', () => {
  const client = createMockClient(false, mockChat('demo-tour', 'ko'))
  const events: ServerMessage[] = []
  client.onMessage((m) => events.push(m))
  client.send({ v: 1, type: 'asks.watch', on: true })
  client.send({ v: 1, type: 'work.watch', on: true })
  vi.advanceTimersByTime(1)
  const approval = events.find((m) => m.type === 'asks.changed')?.asks[0]?.item.approval
  expect(approval?.options.map((o) => o.label)).toEqual(['허용', '거절'])
  client.send({
    ...ref,
    hostId: 'mini',
    sessionId: 'a2',
    type: 'agent.approve',
    itemId: 'work-approval',
    revision: 1,
    optionId: 'yes',
  })
  vi.advanceTimersByTime(1)
  const cards = events.filter((m) => m.type === 'work.changed').at(-1)?.cards
  expect(cards?.find((c) => c.sessionId === 'a2')?.files[0]?.path).toBe('test/upload.test.ts')
  expect(cards?.find((c) => c.sessionId === 'a1')?.files[0]?.path).toBe('src/Header.tsx')
  client.send({ v: 1, type: 'work.watch', on: false })
  expect(mockTickets('ko').every((ticket) => /[가-힣]/.test(ticket.title))).toBe(true)
  expect(mockTickets('en')[0]?.tag).toBe('Release')
})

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
  const { client, updates, snapshot } = open('approval')
  expect(snapshot?.items.at(-1)?.approval?.state).toBe('pending')
  const approve = { ...ref, type: 'agent.approve', itemId: 'review', revision: 1, optionId: 'yes' } as const
  client.send(approve)
  client.send(approve)
  expect(updates()).toHaveLength(1)
  expect(updates()[0]?.items.map((i) => i.kind)).toEqual(['approval', 'diff', 'diff', 'assistant'])
  expect(open('approval').snapshot?.items.at(-1)?.approval?.state).toBe('pending')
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

test.each([
  ['ko', '릴리스 노트 초안 써줘', '릴리스 노트 초안', '초안 승인', '첨부 파일'],
  ['en', 'Draft release notes', 'Release notes draft', 'Approve', 'attachments'],
] as const)('new chats draft release notes with separate changes in %s', (lang, text, title, approval, files) => {
  const { client, updates } = open('empty', lang)
  client.send({ ...ref, type: 'agent.send', text })
  expect(updates().at(-1)?.items.at(-1)?.text?.split('\n')).toEqual([
    '## ' + title,
    '',
    expect.stringContaining(approval),
    expect.stringContaining(files),
  ])
})

test.each([
  ['ko', '0', '0', '1. 새 대화를 여세요.', '4. ', '답변'],
  ['en', '1', '1', '- [ ] Create a team.', '- [ ] ', 'teammates'],
] as const)('guides follow the selected audience and format in %s', (lang, readers, format, first, last, topic) => {
  const { client, updates } = open('questions', lang)
  const answers = [
    { questionId: 'readers', optionIds: [readers] },
    { questionId: 'format', optionIds: [format] },
  ]
  client.send({ ...ref, type: 'agent.answer', itemId: 'choices', revision: 1, answers })
  const lines = updates().at(-1)?.items.at(-1)?.text?.split('\n')
  expect(lines).toHaveLength(4)
  expect(lines?.[0]).toBe(first)
  expect(lines?.[3]?.startsWith(last)).toBe(true)
  expect(lines?.[3]).toContain(topic)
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

test('send now preserves queued edits and files across reattachment and ignores duplicate sends', () => {
  const { client, updates } = open('queue')
  const items: ServerMessage[] = []
  client.onMessage((m) => items.push(m))
  client.send({
    ...ref,
    type: 'agent.queue',
    action: { op: 'edit', messageId: 'm2', version: 'm2-1', text: 'Review this' },
  })
  const send = { ...ref, type: 'agent.queue', action: { op: 'send', messageId: 'm2' } } as const
  client.send(send)
  client.send(send)
  expect(
    updates()
      .at(-1)
      ?.queue?.messages.map((m) => m.id),
  ).toEqual(['m1', 'm3'])
  client.send({ ...ref, type: 'agent.detach' })
  client.send({ ...ref, type: 'agent.attach' })
  vi.advanceTimersByTime(1)
  const snapshot = items.filter((m) => m.type === 'agent.snapshot').at(-1)
  expect(snapshot?.items.filter((i) => i.text === 'Review this')).toEqual([
    expect.objectContaining({ kind: 'user', files: ['design.png'] }),
  ])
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

test('the tour saves a caption once without any file changes', () => {
  const { client, updates } = open('tour')
  const save = { ...ref, type: 'agent.approve', itemId: 'review', revision: 1, optionId: 'yes' } as const
  client.send(save)
  client.send(save)
  expect(updates()).toHaveLength(1)
  expect(updates()[0]?.items.map((i) => i.kind)).toEqual(['approval', 'assistant'])
  expect(open('tour').snapshot?.items.at(-1)?.approval?.state).toBe('pending')
})

test('low memory: the card or the stop button ends the task once, and keeping it leaves it running', () => {
  const choose = (optionId: string) =>
    ({ ...ref, type: 'agent.approve', itemId: 'review', revision: 1, optionId }) as const
  for (const message of [choose('yes'), { ...ref, type: 'agent.stop' } as const]) {
    const { client, updates } = open('resources')
    client.send(message)
    client.send(choose('yes'))
    expect(updates()).toHaveLength(1)
    const { items, working } = updates()[0]!
    expect(working).toBe(false)
    expect(items.map((i) => i.tool?.state ?? i.approval?.selected ?? i.kind)).toEqual([
      'interrupted',
      'yes',
      'assistant',
    ])
  }
  const { client, updates } = open('resources')
  client.send(choose('no'))
  expect(updates()[0]?.working).toBe(true)
  expect(updates()[0]?.items.map((i) => i.kind)).toEqual(['approval', 'assistant'])
})
