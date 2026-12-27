// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { emptyChannels } from '@pitter/protocol'
import { button, click, content, findButton, render, route, router, Button, Box } from './native'
import { connection, data, go } from './chat-native'
import { members, teams, sessions } from './fixture'

vi.mock('../src/ui/icons', () => ({ Icon: () => null }))
vi.mock('../src/ui/head', () => ({
  MeButton: () => null,
  HeadSearch: Box,
  FloatButton: Button,
  FloatSpace: () => null,
}))
let Dms
beforeEach(async () => {
  Dms = (await import('../app/(tabs)/dms')).default
  connection.lists = {
    ...connection.lists,
    sessions: sessions(),
    teams: { members, teams: [...teams, { ...teams[0], id: 'copy', name: 'Second', memberIds: ['seoha'] }] },
  }
  data.rooms = { phase: 'ready', data: emptyChannels() }
})
const longPress = (prefix) =>
  act(async () => {
    document
      .querySelector('button[aria-label^="' + prefix + '"]')
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
  })
test('new empty teams stay manageable in All until the first Bot joins', async () => {
  connection.lists.teams.teams.push({ ...teams[0], id: 'fresh', name: 'Fresh', memberIds: [] })
  await render(<Dms />)
  expect(button('Fresh, team.count 0')).toBeDefined()
  expect(button('menu.more Fresh')).toBeDefined()
  await click('filter.title, filter.all')
  await click('status.work')
  expect(findButton('menu.more Fresh')).toBeUndefined()
})
test('only the first team owns a shared Bot, even while folded or filtered', async () => {
  await render(<Dms />)
  expect(button('team.noTeam')).toBeDefined()
  expect(content()).not.toContain('Second')
  await click('Release, team.count 3')
  expect(findButton('menu.more 서하')).toBeUndefined()
  await click('filter.title, filter.all')
  await click('status.work')
  expect(content()).not.toContain('team.noTeam')
  await click('Release, team.count 1')
  expect(button('menu.more 서하')).toBeDefined()
})
test('long press and more open the same Bot actions without opening the DM', async () => {
  await render(<Dms />)
  await longPress('서하 - Release')
  expect(go).not.toHaveBeenCalled()
  expect(button('서하 bot.edit')).toBeDefined()
  expect(button('서하 menu.chat')).toBeDefined()
  await click('common.close')
  expect(findButton('서하 bot.edit')).toBeUndefined()
  await click('menu.more 서하')
  await click('서하 bot.removeBot')
  expect(router.push).toHaveBeenCalledWith({ pathname: '/bot/[id]', params: { id: 'seoha', remove: '1' } })
})
test('creation needs a connected roster and leaves compose intact', async () => {
  await render(<Dms />)
  await click('menu.add')
  expect(button('menu.addBot')).toBeDefined()
  await click('menu.addTeam')
  expect(router.push).toHaveBeenCalledWith({ pathname: '/team/[id]', params: { id: 'new' } })
  connection.phase.kind = 'offline'
  await render(<Dms />)
  expect(button('menu.add').disabled).toBe(true)
  await click('bots.compose')
  expect(router.push).toHaveBeenCalledWith('/new')
})
test('Bot management rows expose actions and team deletion goes to confirmation', async () => {
  const Bots = (await import('../app/bots')).default
  await render(<Bots />)
  await longPress('서하')
  await click('서하 menu.teams')
  expect(router.push).toHaveBeenCalledWith({ pathname: '/bot/[id]', params: { id: 'seoha' } })
  await longPress('Release')
  await click('Release team.remove')
  expect(router.push).toHaveBeenCalledWith({ pathname: '/team/[id]', params: { id: 'release', remove: '1' } })
})
test('team headers open settings without folding and new chats fall back to delegation', async () => {
  data.rooms.phase = 'unsupported'
  await render(<Dms />)
  await longPress('Release, team.count')
  await click('Release team.edit')
  expect(router.push).toHaveBeenCalledWith({ pathname: '/team/[id]', params: { id: 'release' } })
  await click('menu.more 서하')
  await click('서하 menu.chat')
  expect(router.push).toHaveBeenCalledWith({ pathname: '/new', params: { member: 'seoha' } })
})
test('delete routes show the existing confirmation before calling the API', async () => {
  const Team = (await import('../app/team/[id]')).default
  const Bot = (await import('../app/bot/[id]')).default
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  route.params = { id: 'release', remove: '1' }
  await render(<Team />)
  expect(content()).toContain('team.removeTitle Release')
  expect(button('changes.cancel')).toBeDefined()
  route.params = { id: 'seoha', remove: '1' }
  await render(<Bot />)
  expect(content()).toContain('bot.removeTitle 서하')
  expect(button('bot.remove')).toBeDefined()
  expect(request).not.toHaveBeenCalled()
})
test('adding a Bot uses the existing editor and live roster updates appear under No team', async () => {
  await render(<Dms />)
  await click('menu.add')
  await click('menu.addBot')
  expect(router.push).toHaveBeenCalledWith({ pathname: '/bot/[id]', params: { id: 'new' } })
  connection.lists.teams.members = [...members, { ...members[2], id: 'newbot', name: 'New Bot' }]
  await render(<Dms />)
  expect(button('menu.more New Bot')).toBeDefined()
  await click('team.noTeam')
  expect(findButton('menu.more New Bot')).toBeUndefined()
})
