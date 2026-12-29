import { ASSISTANT_ID, DEFAULT_PERSONALITY, type Member } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { botMoves, findMoves, type MoveGroup, type MoveItem } from '../src/chrome/quick-move.js'

const item = (group: MoveGroup, title: string, detail = '', keywords?: string): MoveItem => ({
  id: `${group}:${title}`,
  group,
  title,
  detail,
  ...(keywords ? { keywords } : {}),
  run: () => {},
})
const titles = (items: MoveItem[], q: string) => findMoves(items, q).map((x) => x.title)

test('without a query, shows only the first few of each kind and all actions', () => {
  const many = (g: MoveGroup) => Array.from({ length: 8 }, (_, i) => item(g, `${g}${i}`))
  const found = findMoves([...many('chats'), ...many('actions')], ' ')
  expect(found.filter((x) => x.group === 'chats')).toHaveLength(5)
  expect(found.filter((x) => x.group === 'actions')).toHaveLength(8)
})

test('orders by start of title, start of word, then the rest', () => {
  const items = [
    item('spaces', 'main', 'MacBook · tabs'),
    item('spaces', 'crabtabs'),
    item('spaces', 'feat/tabs'),
    item('chats', 'Tabs fix'),
  ]
  expect(titles(items, 'TABS')).toEqual(['Tabs fix', 'feat/tabs', 'crabtabs', 'main'])
})

test('several words must all be present, in any order', () => {
  const items = [item('spaces', 'main', 'MacBook · krill'), item('spaces', 'main', 'Mac mini · st')]
  expect(findMoves(items, 'mini main').map((x) => x.detail)).toEqual(['Mac mini · st'])
  expect(titles([item('chats', 'Fix bug', '', 'claude')], 'claude bug')).toEqual(['Fix bug'])
  expect(titles(items, 'no such words')).toEqual([])
})

test('lists bots without a chat, never the assistant, and opens the picked one', () => {
  const bot = (id: string, session?: Member['session']): Member => ({
    id,
    name: id,
    color: '#D0694A',
    role: 'QA',
    engine: 'claude',
    personality: DEFAULT_PERSONALITY,
    instructions: '',
    session,
    createdAt: 1,
  })
  const open = vi.fn()
  const busy = { hostId: 'h1', worktreeId: 'w1', sessionId: 's1' }
  const moves = botMoves([bot(ASSISTANT_ID), bot('busy', busy), bot('idle')], [busy], open)
  expect(moves.map((x) => x.title)).toEqual(['idle'])
  moves[0]!.run()
  expect(open).toHaveBeenCalledWith('idle')
})
