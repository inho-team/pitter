import { expect, test } from 'vitest'
import { priorChats, threadHistory } from '../src/channels/history.js'

const turn = (id: string) => ({
  id,
  at: 1,
  text: id,
  threadId: id,
  roomId: 'dm:lead',
  name: '',
  author: null,
  targets: ['lead'],
})

test('only the last three prior conversations with the addressed bot in this user store are included', () => {
  const now = turn('now')
  const history = [
    ...['old', 'one', 'two', 'three'].map(turn),
    { ...turn('channel'), roomId: 'room' },
    { ...turn('other'), roomId: 'dm:other' },
    { ...turn('misdirected'), targets: ['other'] },
    { ...turn('agent'), author: 'other' },
    { ...turn('same'), threadId: now.id },
    now,
    turn('future'),
  ]
  expect(priorChats(history, now, 'lead')).toEqual(['one', 'two', 'three'].map((text) => [['User', text]]))
  expect(priorChats(history, now, 'other')).toEqual([])
  expect(priorChats(history, { ...now, author: 'agent' }, 'lead')).toEqual([])
  expect(priorChats([now], now, 'lead')).toEqual([])
})

test('thread excerpts retain older decisions and both ends of long pastes within the serialized byte budget', () => {
  const rows = Array.from({ length: 41 }, (_, i) => ({ ...turn(String(i)), text: i + '한글😀\u0000'.repeat(700) }))
  rows[40]!.text = '```ts\n' + 'x'.repeat(30000) + '\n```\nwhy?'
  rows[39]!.text = 'z'.repeat(5000)
  const history = threadHistory(rows)
  expect(history.earlier).toHaveLength(30)
  expect(history.earlier[0]![1]).toMatch(/^1한글/)
  expect(history.recent).toHaveLength(10)
  expect(history.recent[8]![1]).toBe(rows[39]!.text)
  expect(history.recent[9]![1]).toMatch(/^```ts[\s\S]+why\?$/)
  expect(Buffer.byteLength(JSON.stringify(history))).toBeLessThan(32768)
})

test('channel summaries preserve the original question and latest response only in the current room', () => {
  const room = (id: string, threadId = id) => ({ ...turn(id), roomId: 'team', threadId })
  const now = room('now')
  const rows = [
    room('request'),
    room('middle', 'request'),
    room('result', 'request'),
    turn('private'),
    { ...room('while absent'), targets: ['other'] },
    { ...room('another answer'), author: 'other', targets: [] },
    now,
  ]
  expect(priorChats(rows, now, 'lead')).toEqual([
    [
      ['User', 'request'],
      ['User', 'result'],
    ],
  ])
  expect(priorChats(rows, room('missing'), 'lead')).toEqual([])
})
