// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, test, expect, vi } from 'vitest'
import { emptyChannels } from '@pitter/protocol'
import {
  advance,
  button,
  click,
  content,
  input,
  pending,
  render,
  router,
  type,
  scrollToOffset,
  findButton,
} from './native'
import { connection, data } from './chat-native'
import { members, teams } from './fixture'
import { SETTLE_MS } from '../src/state/press'
import { RequestFailed } from '../src/connection/api'

vi.mock('../src/ui/icons', () => ({ Icon: () => null }))
vi.mock('../src/ui/visual', () => ({ Visual: () => null }))
vi.mock('../src/ui/workflow', () => ({ runHref: vi.fn() }))
const post = vi.fn()
const room = { id: 'r', name: 'Release', leadId: 'seoha', participants: [{ memberId: 'seoha' }, { memberId: 'taeo' }] }
const root = {
  roomId: 'r',
  threadId: 'first',
  id: 'first',
  author: null,
  targets: ['taeo'],
  text: '@태오 check',
  at: 1,
}
let RoomList, RoomComposer
beforeEach(async () => {
  vi.doUnmock('../src/ui/suggest')
  ;({ RoomList } = await import('../src/ui/room'))
  ;({ RoomComposer } = await import('../src/ui/room-composer'))
  connection.lists = { ...connection.lists, teams: { teams, members } }
  connection.rooms = { act: post }
  post.mockResolvedValue(undefined)
  data.rooms = { phase: 'ready', data: { ...emptyChannels(), rooms: [room], messages: [root] } }
  await advance(SETTLE_MS)
})
const compose = (thread, roomId = 'r') =>
  render(<RoomComposer key={roomId + '/' + thread} roomId={roomId} thread={thread} name="Release" />)
const field = 'room.placeholder Release'
test('replies identify the original recipient unless a direct, team or universal call takes precedence', async () => {
  await compose('first')
  expect(content()).toContain('room.takes 태오')
  for (const text of ['@all check', '@서하 check', '@Release check']) {
    await type('room.reply', text)
    expect(content()).not.toContain('room.takes')
  }
  await type('room.reply', 'no call')
  expect(content()).toContain('room.takes 태오')
  data.rooms.data.messages = [{ ...root, targets: ['taeo', 'seoha'] }]
  await compose('first')
  expect(content()).toContain('room.takesLead 서하')
})
test('sending a thread draft does not clear its channel or another channel', async () => {
  await compose()
  await type(field, 'channel')
  await compose('first')
  expect(input('room.reply').value).toBe('')
  await type('room.reply', ' reply ')
  await compose(undefined, 'other')
  expect(input(field).value).toBe('')
  await type(field, 'different')
  await compose('first')
  expect(input('room.reply').value).toBe(' reply ')
  await click('talk.send')
  expect(post).toHaveBeenCalledExactlyOnceWith({
    kind: 'post',
    roomId: 'r',
    threadId: 'first',
    text: 'reply',
    id: expect.any(String),
  })
  expect(input('room.reply').value).toBe('')
  await compose()
  expect(input(field).value).toBe('channel')
  await compose(undefined, 'other')
  expect(input(field).value).toBe('different')
  await compose('first')
  expect(input('room.reply').value).toBe('')
})
test('a successful send retains text appended during the request', async () => {
  const { haptics } = await import('../src/ui/haptics')
  haptics.select.mockClear()
  haptics.success.mockClear()
  const result = pending()
  post.mockReturnValueOnce(result.promise)
  await compose()
  await type(field, 'first')
  await click('talk.send')
  expect(input(field).disabled).toBe(false)
  expect(button('talk.send').disabled).toBe(true)
  expect(haptics.select).toHaveBeenCalledOnce()
  expect(haptics.success).not.toHaveBeenCalled()
  await type(field, 'first next')
  await act(async () => result.resolve())
  expect(input(field).value).toBe('next')
  expect(haptics.success).toHaveBeenCalledOnce()
  await advance(SETTLE_MS)
  await click('talk.send')
  expect(post.mock.calls[1][0].text).toBe('next')
  expect(post.mock.calls[1][0].id).not.toBe(post.mock.calls[0][0].id)
})
test('retry reuses the id for unknown outcomes, editing after refusal generates a new id', async () => {
  post
    .mockRejectedValueOnce(new RequestFailed('unreachable'))
    .mockRejectedValueOnce(new RequestFailed('refused', 'Too long'))
  await compose()
  await type(field, 'draft')
  await click('talk.send')
  expect(content()).toContain('room.sendUnknown')
  expect(input(field).value).toBe('draft')
  await advance(SETTLE_MS)
  await click('talk.send')
  expect(post.mock.calls[1][0]).toEqual(post.mock.calls[0][0])
  expect(content()).toContain('room.sendFailed Too long')
  await type(field, 'short')
  expect(content()).not.toContain('room.sendFailed')
  await advance(SETTLE_MS)
  await click('talk.send')
  expect(post.mock.calls[2][0].id).not.toBe(post.mock.calls[0][0].id)
})
test('offline room keeps typing available but disables server actions until reconnect', async () => {
  connection.phase.kind = 'offline'
  await compose()
  await type(field, 'wait')
  await click('room.tools')
  expect(content()).toContain('room.offline')
  for (const label of ['talk.send', 'room.call', 'room.skill']) expect(button(label).disabled).toBe(true)
  await click('talk.send')
  expect(post).not.toHaveBeenCalled()
  connection.phase.kind = 'connected'
  await compose()
  await click('talk.send')
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ text: 'wait' }))
})
test('room list distinguishes empty threads and opens replies for the exact message', async () => {
  await render(<RoomList roomId="r" lines={[]} empty="no posts" />)
  expect(content()).toBe('no posts')
  await render(<RoomList roomId="r" thread="first" lines={[]} empty="no posts" />)
  expect(content()).toBe('room.threadEmpty')
  const line = { message: root, mine: true, runs: [], replies: 2 }
  await render(<RoomList roomId="r" lines={[line]} empty="no posts" />)
  expect(content()).toContain('room.me')
  expect(document.querySelector('[data-weight="600"]').textContent).toBe('@태오')
  await click('room.replies 2')
  expect(router.push).toHaveBeenCalledExactlyOnceWith({ pathname: '/room/[id]', params: { id: 'r', thread: 'first' } })
})

test('a new DM without a team default has no picker and sends no location', async () => {
  await render(<RoomComposer roomId="dm:seoha" dm="seoha" name="Release" />)
  expect(content()).not.toContain('room.where')
  await type('dm.placeholder Release', 'Hello')
  await click('talk.send')
  expect(post).toHaveBeenCalledExactlyOnceWith({
    kind: 'post',
    id: expect.any(String),
    roomId: 'dm:seoha',
    text: 'Hello',
  })
})

test('a file workflow delegates location selection to the server without a manual pick', async () => {
  const run = { id: 'run', state: 'waiting', choices: [{ id: 'w', name: 'Implement', work: true }] }
  const line = { message: root, mine: true, runs: [{ run }] }
  await render(<RoomList roomId="r" lines={[line]} empty="no posts" />)
  expect(button('Implement').disabled).toBe(false)
  await click('Implement')
  expect(post).toHaveBeenCalledExactlyOnceWith({ kind: 'choose', runId: 'run', workflowId: 'w' })
})

test('a separate location must be requested explicitly', async () => {
  const run = { id: 'run', state: 'waiting', choices: [{ id: 'w', name: 'Implement', work: true }] }
  const line = { message: root, mine: true, runs: [{ run }] }
  await render(<RoomList roomId="r" lines={[line]} empty="no posts" />)
  await click('room.where, room.auto')
  await click('room.newLocation')
  await click('Implement')
  expect(post).toHaveBeenCalledExactlyOnceWith({ kind: 'choose', runId: 'run', workflowId: 'w', fresh: true })
})

test('only the ticket linked to this room and thread appears on its root', async () => {
  const { tickets } = await import('./fixture')
  const ticket = { ...tickets[1], thread: { roomId: 'r', threadId: 'first' } }
  connection.lists = {
    ...connection.lists,
    tickets: [ticket, { ...tickets[0], thread: { roomId: 'other', threadId: 'first' } }],
  }
  const line = { message: root, mine: true, runs: [] }
  await render(<RoomList roomId="r" lines={[line]} empty="no posts" />)
  expect(content()).not.toContain(tickets[0].title)
  await click('PIT-40 · ' + ticket.title + ' · tickets.progress')
  expect(router.push).toHaveBeenCalledExactlyOnceWith({ pathname: '/ticket/[id]', params: { id: ticket.id } })
})

test('a reply previews its own parent without putting the quote in the draft', async () => {
  await compose('first')
  expect(content()).toContain(root.text)
  expect(input('room.reply').value).toBe('')
  await compose()
  expect(content()).not.toContain(root.text)
})

test('consecutive bot messages share one role label until the author changes', async () => {
  const lines = [0, 0, 1, 0].map((index, i) => ({
    message: { ...root, id: String(i), author: members[index].id, text: 'update ' + i },
    author: members[index],
    mine: false,
    runs: [],
  }))
  await render(<RoomList roomId="r" lines={lines} empty="no posts" />)
  expect(content().split(members[0].role)).toHaveLength(3)
  expect(content()).toContain(members[1].role)
  expect(content()).toContain('update 1')
})

test('new replies offer a jump only while reading older messages', async () => {
  const lines = [{ message: root, mine: true, runs: [] }]
  const show = () => render(<RoomList roomId="r" thread="first" lines={[...lines]} empty="" />)
  await show()
  const el = document.querySelector('[data-row]').parentElement
  act(() => {
    el.scrollTop = 240
    el.dispatchEvent(new Event('scroll'))
  })
  expect(findButton('talk.latest')).toBeUndefined()
  lines.push({
    message: { ...root, id: 'next', author: 'seoha', text: 'Ready' },
    author: members[0],
    mine: false,
    runs: [],
  })
  await show()
  expect(scrollToOffset).not.toHaveBeenCalled()
  await click('talk.latest')
  expect(scrollToOffset).toHaveBeenCalledExactlyOnceWith({ offset: 0, animated: false })
})

test('both room palettes preserve normal text contrast', async () => {
  const { contrastOf } = await import('@pitter/protocol')
  const { ownBubble } = await import('../src/ui/room-surface')
  for (const dark of [false, true]) {
    const { backgroundColor, ink } = ownBubble(dark)
    expect(contrastOf(ink, backgroundColor)).toBeGreaterThanOrEqual(4.5)
  }
})

test('channel tools insert a mention and close without submitting the draft', async () => {
  await compose()
  expect(findButton('room.call')).toBeUndefined()
  await click('room.tools')
  await click('room.call')
  expect(input(field).value).toBe('@')
  expect(findButton('room.call')).toBeUndefined()
  expect(post).not.toHaveBeenCalled()
})

test('DM tools keep the draft while resizing and offer skills without channel mentions', async () => {
  connection.rooms.skills = vi.fn().mockResolvedValue({ commands: [], pending: false })
  await render(<RoomComposer roomId="dm:seoha" dm="seoha" name="Release" />)
  const hint = 'dm.placeholder Release'
  await type(hint, 'Keep this')
  await click('room.tools')
  expect(findButton('room.call')).toBeUndefined()
  await click('room.grow')
  expect(input(hint).value).toBe('Keep this')
  await click('room.tools')
  await click('room.shrink')
  expect(input(hint).value).toBe('Keep this')
  await type(hint, '')
  await click('room.tools')
  await click('room.skill')
  expect(input(hint).value).toBe('/')
  expect(post).not.toHaveBeenCalled()
})

test('room title slot preserves its accessible name, navigation and the standard back button', async () => {
  vi.doMock('expo-status-bar', () => ({ StatusBar: () => null }))
  vi.doMock('../src/ui/columns', () => ({
    useSide: () => false,
    useColumns: () => 'one',
    useFirst: () => false,
    useWindowInsets: () => ({ top: 0 }),
    useStripHeight: () => 0,
  }))
  const { Screen } = await vi.importActual('../src/ui/parts')
  const { RoomTitle } = await import('../src/ui/room-surface')
  const open = vi.fn()
  await render(
    <Screen
      back
      fill
      chat
      title="#Release"
      subtitle="Working"
      onTitle={open}
      renderTitle={(props) => <RoomTitle {...props} people={members} />}
    >
      Body
    </Screen>,
  )
  expect(document.querySelector('[role="header"]').textContent).toBe('#Release')
  await click('#Release, Working')
  expect(open).toHaveBeenCalledOnce()
  await click('common.back')
  expect(router.back).toHaveBeenCalledOnce()
})
