// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { timeline } from '../src/chrome/activity-timeline.js'
import { summary } from './fake-client.js'
import { AppRail } from '../src/chrome/AppRail.js'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
test('the bell opens notifications even with zero pending items', () => {
  const box = document.body.appendChild(document.createElement('div'))
  const root = createRoot(box)
  const open = vi.fn()
  const render = (count: number) =>
    act(() =>
      root.render(
        <AppRail
          panel={count ? 'notifications' : undefined}
          needsYou={count}
          onPanel={open}
          onView={vi.fn()}
          onTool={vi.fn()}
          onMove={vi.fn()}
          onSettings={vi.fn()}
        />,
      ),
    )
  render(0)
  const bell = box.querySelectorAll('button')[0]!
  expect(bell.disabled).toBe(false)
  expect(bell.getAttribute('aria-label')).toMatch(/알림 열기|Open notifications/)
  expect(box.querySelector('.rail-badge')).toBeNull()
  act(() => bell.click())
  expect(open).toHaveBeenCalledWith('notifications')
  render(101)
  expect(bell.getAttribute('aria-pressed')).toBe('true')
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
