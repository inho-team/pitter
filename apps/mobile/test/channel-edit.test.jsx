// @vitest-environment jsdom
import React from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { emptyChannels } from '@pitter/protocol'
import { advance, button, click, render, route, router, select, type } from './native'
import { connection, data } from './chat-native'
import { members, teams } from './fixture'
import { SETTLE_MS } from '../src/state/press'
vi.mock('../src/ui/icons', () => ({ Icon: () => null }))
const room = {
  id: 'r',
  name: 'Notes',
  leadId: 'taeo',
  participants: [
    { memberId: 'seoha', ref: null },
    { memberId: 'taeo', ref: { hostId: 'pc', worktreeId: 'custom' } },
  ],
}
let Editor
beforeEach(async () => {
  Editor = (await import('../app/new-room')).default
  route.params = { id: 'r' }
  connection.lists = { ...connection.lists, teams: { teams, members } }
  connection.rooms = { act: vi.fn() }
  data.rooms = { phase: 'ready', data: { ...emptyChannels(), rooms: [room, { ...room, id: 'other', name: 'Other' }] } }
  await advance(SETTLE_MS)
})
test('renaming a legacy channel keeps its lead, explicit null and custom worktree', async () => {
  await render(<Editor />)
  expect(button('room.save').disabled).toBeFalsy()
  await type('room.name', 'Other')
  expect(button('room.save').disabled).toBe(true)
  await type('room.name', 'Draft')
  await click('room.save')
  expect(connection.rooms.act).toHaveBeenCalledWith({
    kind: 'room',
    id: 'r',
    room: { name: 'Draft', teamIds: [], botIds: ['seoha', 'taeo'], leadId: 'taeo', participants: room.participants },
  })
  expect(router.back).toHaveBeenCalledOnce()
})
test('participants can be added and selected as lead', async () => {
  await render(<Editor />)
  await click('하린')
  await select('room.leadBot', 'harin')
  await click('room.save')
  expect(connection.rooms.act).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'r',
      room: expect.objectContaining({ leadId: 'harin', botIds: ['seoha', 'taeo', 'harin'] }),
    }),
  )
})
test('an unavailable saved worktree can be explicitly cleared', async () => {
  await render(<Editor />)
  await click('태오, pc · custom')
  await click('dm.noPlace')
  await click('room.save')
  expect(connection.rooms.act.mock.calls[0][0].room.participants).toEqual([
    { memberId: 'seoha', ref: null },
    { memberId: 'taeo', ref: null },
  ])
})
test('creation still sends no existing id and opens the created room', async () => {
  route.params = {}
  connection.rooms.state = { data: { rooms: [{ id: 'created', name: 'Launch' }] } }
  await render(<Editor />)
  await type('room.name', 'Launch')
  await click('Release')
  await click('room.save')
  expect(connection.rooms.act).toHaveBeenCalledWith({
    kind: 'room',
    room: expect.objectContaining({ name: 'Launch', teamIds: ['release'] }),
  })
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/room/[id]', params: { id: 'created' } })
})
