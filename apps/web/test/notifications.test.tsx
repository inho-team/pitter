// @vitest-environment jsdom
import { emptyChannels } from '@pitter/protocol'
import { mockTeams } from '../src/api/mock/teams.js'
import { activityProfiles, messageProfiles } from '../src/chrome/notification-profiles.js'
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { timeline } from '../src/chrome/activity-timeline.js'
import { summary } from './fake-client.js'
import { NotificationBell } from '../src/chrome/NotificationsPanel.js'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
test('the bell opens notifications even with zero pending items', () => {
  const box = document.body.appendChild(document.createElement('div'))
  const root = createRoot(box)
  const open = vi.fn()
  const buttonRef = createRef<HTMLButtonElement>()
  const render = (count: number) =>
    act(() => root.render(<NotificationBell buttonRef={buttonRef} count={count} open={count > 0} onClick={open} />))
  render(0)
  const bell = box.querySelectorAll('button')[0]!
  expect(bell.disabled).toBe(false)
  expect(bell.getAttribute('aria-label')).toMatch(/알림 열기|Open notifications/)
  expect(box.querySelector('.rail-badge')).toBeNull()
  act(() => bell.click())
  expect(open).toHaveBeenCalledOnce()
  render(101)
  expect(bell.getAttribute('aria-expanded')).toBe('true')
  expect(bell.textContent).toBe('99+')
  act(() => root.unmount())
})

test('upgrade history supplements missing completions without revealing hidden sessions or duplicating events', () => {
  const now = Date.now()
  const done = summary({ done: true, updatedAt: now - 2 })
  const hidden = summary({ hidden: true, done: true, updatedAt: now, sessionId: 'hidden' })
  const runs = [
    {
      id: 'run',
      workflowId: 'wf',
      number: 1,
      trigger: 'private',
      ticketId: null,
      status: 'canceled' as const,
      steps: {},
      startedAt: now - 4,
      endedAt: now - 1,
    },
  ]
  const expected = [
    { kind: 'canceled' as const, at: now - 1, runId: 'run' },
    { kind: 'workDone' as const, at: now - 2, hostId: done.hostId, sessionId: done.sessionId },
  ]
  expect(timeline([], runs, [done, hidden], now)).toEqual(expected)
  expect(
    timeline(
      [...expected, { kind: 'answered', at: now, hostId: hidden.hostId, sessionId: 'hidden' }],
      runs,
      [done, hidden],
      now,
    ),
  ).toEqual(expected)
  expect(timeline(expected, runs, [done, hidden], now + 30 * 86400000)).toEqual([])
})

test('direct messages use one profile and channels put the sender ahead of another participant', () => {
  const data = emptyChannels()
  const { members } = mockTeams('en')
  const model = { members, rooms: { data } }
  const participants = ['m1', 'm2', 'm3'].map((memberId) => ({ memberId, ref: null }))
  data.rooms.push({ id: 'general', name: 'General', leadId: 'm2', participants })
  const ids = (roomId: string, author: string | null) => messageProfiles(model, { roomId, author }).map((m) => m.id)
  expect(ids('dm:m1', 'm1')).toEqual(['m1'])
  expect(ids('dm:m2', null)).toEqual(['m2'])
  expect(ids('general', 'm3')).toEqual(['m3', 'm1'])
  expect(ids('general', null)).toEqual(['m2', 'm1'])
  expect(ids('general', 'deleted')).toEqual([])
  expect(ids('missing', null)).toEqual([])
})

test('session notifications match the host and prefer the channel owner over a personal binding', () => {
  const data = emptyChannels()
  const { members } = mockTeams('en')
  const model = { members, rooms: { data } }
  const session = { hostId: 'mac', sessionId: 'a1' }
  expect(activityProfiles(model, session).map((m) => m.id)).toEqual(['m1'])
  expect(activityProfiles(model, { ...session, hostId: 'other' })).toEqual([])
  data.sessions.push({
    ...session,
    memberId: 'm2',
    worktreeId: 'w',
    roomId: 'dm:m2',
    threadId: 'thread',
    agent: 'claude',
  })
  expect(activityProfiles(model, session).map((m) => m.id)).toEqual(['m2'])
})
