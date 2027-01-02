// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { ASSISTANT_ID, emptyChannels } from '@pitter/protocol'
import { advance, Box, Button, button, click, content, Empty, findButton, render, router } from './native'
import { connection, data, live, go } from './chat-native'
import { approvalItem, assistant, hosts, members, sessions, teams, trees } from './fixture'
import { SETTLE_MS } from '../src/state/press'

vi.mock('../src/state/device-prefs', () => ({ showHomeWorktrees: () => false, saveHomeWorktrees: vi.fn() }))
vi.mock('../src/ui/icons', () => ({ Icon: Empty }))
vi.mock('../src/ui/head', () => ({
  HeadSearch: Box,
  FloatButton: Button,
  FloatSpace: Empty,
  HomeMark: Empty,
  MeButton: Empty,
}))
vi.mock('../src/ui/use-schedule', () => ({ useTodayCount: () => 0 }))
vi.mock('../src/ui/space', () => ({ SpaceCard: Empty }))
vi.mock('../src/ui/workflow', () => ({ RunCard: Empty }))
let Home, Dms, Activity
const ref = { hostId: 'pc', sessionId: 'upload' }
const permission = { ...ref, item: approvalItem('permit', 'Confirm operation', 'read notes') }
const question = {
  ...ref,
  item: {
    id: 'q',
    revision: 1,
    kind: 'question',
    ask: {
      state: 'pending',
      questions: [{ id: 'task', text: 'Choose a task', multi: false, options: [{ id: 'x', label: 'Write' }] }],
    },
  },
}
const channels = () => ({
  ...emptyChannels(),
  rooms: [
    { id: 'a', name: 'Review room', participants: [{ memberId: 'seoha' }] },
    { id: 'b', name: 'Build room', participants: [] },
  ],
  messages: [
    { id: 'm', roomId: 'a', text: 'Please review' },
    { id: 'n', roomId: 'b', text: 'Compile' },
  ],
  runs: [
    { id: 'review', messageId: 'm', state: 'waiting' },
    { id: 'build', messageId: 'n', state: 'running' },
  ],
})
beforeEach(async () => {
  ;({ default: Home } = await import('../app/(tabs)/index'))
  ;({ default: Dms } = await import('../app/(tabs)/dms'))
  ;({ default: Activity } = await import('../app/(tabs)/activity'))
  connection.lists = {
    ...connection.lists,
    hosts,
    sessions: sessions(Date.now()),
    trees: Object.fromEntries(Object.entries(trees).map(([id, repos]) => [id, { repos }])),
    teams: {
      members: members.map((m) => (m.id === 'taeo' ? { ...m, session: { ...ref, worktreeId: 'upload' } } : m)),
      teams: [...teams, { ...teams[0], id: 'another', name: 'Other' }],
      assistant,
    },
  }
  data.rooms = { phase: 'ready', data: channels() }
  data.asks = [permission, question]
  live.approve.mockResolvedValue('sent')
})
const labels = () => Array.from(document.querySelectorAll('button[aria-label]'), (b) => b.getAttribute('aria-label'))
const rows = (name) => labels().filter((label) => label.startsWith(name))
async function filter(from, to) {
  await click('filter.title, ' + from)
  const option = document.querySelector('section button[aria-label="' + to + '"]')
  expect(option).not.toBeNull()
  await act(async () => option.click())
}
test('home deduplicates shared members and places the assistant above the team', async () => {
  await render(<Home />)
  expect(rows('서하')).toHaveLength(1)
  expect(rows('태오')).toHaveLength(1)
  expect(rows('bots.assistant')).toHaveLength(1)
  expect(labels().indexOf(rows('bots.assistant')[0])).toBeLessThan(labels().indexOf(rows('서하')[0]))
  await click('home.dms')
  expect(rows('서하')).toHaveLength(0)
  expect(rows('Review room')).toHaveLength(1)
  await click('home.dms')
  expect(rows('서하')).toHaveLength(1)
})
test('the line above the list counts only what there is and opens it', async () => {
  connection.lists.tickets = [
    { id: 't1', status: 'todo' },
    { id: 't2', status: 'done' },
  ]
  await render(<Home />)
  expect(content()).not.toContain('floor.title')
  expect(findButton('home.runsWait 0')).toBeUndefined()
  await click('home.todo 1')
  expect(go).toHaveBeenCalledExactlyOnceWith('/tickets')
  const working = labels().find((label) => label.startsWith('home.working'))
  await click(working)
  expect(button(working).getAttribute('aria-pressed')).toBe('true')
  expect(rows('Review room')).toHaveLength(0)
  await click(working)
  expect(rows('Review room')).toHaveLength(1)
})
test('the assistant opens its settings without a menu of one item', async () => {
  await render(<Home />)
  await click('bot.editAssistant')
  expect(document.querySelector('section')).toBeNull()
  expect(router.push).toHaveBeenCalledWith({ pathname: '/bot/[id]', params: { id: ASSISTANT_ID } })
})
test('Home hides worktrees until the device opts in', async () => {
  await render(<Home />)
  expect(rows('home.worktrees')).toHaveLength(0)
  expect(content()).not.toContain('feat/upload')
  expect(rows('Review room')).toHaveLength(1)
})
test('need and work filters change channels, people and worktrees together', async () => {
  const { setHomeWorktrees } = await import('../src/state/home-worktrees')
  setHomeWorktrees(true)
  await render(<Home />)
  await filter('filter.all', 'status.need')
  expect(rows('Review room')).toHaveLength(1)
  expect(rows('Build room')).toHaveLength(0)
  expect(rows('태오')).toHaveLength(1)
  expect(rows('서하')).toHaveLength(0)
  expect(content()).toContain('feat/upload')
  expect(content()).not.toContain('docs/release-0.3.1-result')
  await filter('status.need', 'status.work')
  expect(rows('Build room')).toHaveLength(1)
  expect(rows('Review room')).toHaveLength(0)
  expect(rows('서하')).toHaveLength(1)
  expect(rows('태오')).toHaveLength(0)
  expect(content()).toContain('docs/release-0.3.1-result')
  expect(content()).not.toContain('feat/upload')
  await click('home.all')
  expect(rows('Build room')).toHaveLength(1)
  expect(rows('Review room')).toHaveLength(1)
  await act(async () => setHomeWorktrees(false))
  expect(content()).not.toContain('feat/upload')
  await click(rows('Review room')[0])
  expect(go).toHaveBeenCalledWith({ pathname: '/room/[id]', params: { id: 'a' } })
})
test('DM rows show the number of outstanding questions and open the corresponding private room', async () => {
  await render(<Dms />)
  const preview = rows('태오').find((label) => label.includes('Confirm operation'))
  expect(preview).toBeDefined()
  expect(button(preview).textContent.endsWith('2')).toBe(true)
  await click(preview)
  expect(go).toHaveBeenCalledExactlyOnceWith({ pathname: '/room/[id]', params: { id: 'dm:taeo' } })
  await filter('filter.all', 'status.work')
  expect(rows('태오')).toHaveLength(0)
  expect(rows('서하')).toHaveLength(1)
})
test('on a server without DM support the same row opens its existing session', async () => {
  data.rooms.phase = 'unsupported'
  await render(<Dms />)
  await click(rows('태오').find((label) => label.includes('Confirm operation')))
  expect(go).toHaveBeenCalledExactlyOnceWith({ pathname: '/session/[host]/[id]', params: { host: 'pc', id: 'upload' } })
})
test('activity filters separate questions, approvals and channel requests', async () => {
  await render(<Activity />)
  expect(content()).toContain('Confirm operation')
  expect(content()).toContain('Choose a task')
  expect(content()).toContain('Please review')
  await filter('filter.all', 'filter.ask')
  expect(content()).toContain('Choose a task')
  expect(content()).not.toContain('Confirm operation')
  expect(content()).not.toContain('Please review')
  await filter('filter.ask', 'filter.approval')
  expect(content()).toContain('Confirm operation')
  expect(content()).not.toContain('Choose a task')
  await filter('filter.approval', 'filter.other')
  expect(content()).toContain('Please review')
  expect(content()).not.toContain('Confirm operation')
  await click('home.see')
  expect(go).toHaveBeenCalledWith({ pathname: '/room/[id]', params: { id: 'a' } })
})
test('an inline approval disappears when resolved and activity empties after the last pending session clears', async () => {
  data.rooms.data = emptyChannels()
  await render(<Activity />)
  await advance(SETTLE_MS)
  await click('Allow')
  expect(live.approve).toHaveBeenCalledExactlyOnceWith(permission, permission.item, 'allow')
  expect(content()).toContain('ask.sent')
  data.asks = [question]
  await render(<Activity />)
  expect(content()).not.toContain('Confirm operation')
  expect(content()).toContain('Choose a task')
  await click('Write')
  expect(live.answer).not.toHaveBeenCalled()
  data.asks = []
  connection.lists.sessions.pc = connection.lists.sessions.pc.map((s) => ({ ...s, status: 'idle' }))
  await render(<Activity />)
  expect(content()).toContain('activity.emptyHelp')
})
test('a large approval opens the answer sheet pinned to its id', async () => {
  data.asks = [{ ...ref, item: approvalItem('long', 'Read first', 'a'.repeat(241)) }]
  await render(<Activity />)
  await advance(SETTLE_MS)
  await click('ask.open')
  expect(router.push).toHaveBeenCalledExactlyOnceWith({ pathname: '/answer', params: { first: 'pc/upload/long' } })
})
test('home and activity expose separate virtual rows for their dynamic items', async () => {
  await render(<Home />)
  expect(document.querySelectorAll('[data-row]').length).toBeGreaterThan(4)
  await render(<Activity />)
  expect(document.querySelectorAll('[data-row]').length).toBeGreaterThan(1)
})
test('Home rows open settings and DM actions on long press, leaving taps for navigation', async () => {
  await render(<Home />)
  for (const [prefix, action] of [
    ['Review room', 'Review room room.settings'],
    ['서하', '서하 menu.chat'],
  ]) {
    const row = button(rows(prefix)[0])
    await act(async () => row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })))
    expect(go).not.toHaveBeenCalled()
    await click(action)
  }
  expect(router.push).toHaveBeenCalledWith({ pathname: '/new-room', params: { id: 'a' } })
  expect(go).toHaveBeenCalledWith({ pathname: '/room/[id]', params: { id: 'dm:seoha' } })
})
