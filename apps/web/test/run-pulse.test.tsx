import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, onTestFinished, test, vi } from 'vitest'
import { RunPulse, deriveRunPulse, type RunPulseProps, type PulseEvent } from '../src/agent/RunPulse.js'
import { latestTurn } from '../src/agent/ChatPulse.js'
import { I18nProvider } from '../src/i18n/index.js'
import { useTurnClock } from '../src/agent/use-turn-clock.js'

const events: PulseEvent[] = [
  { id: 'a', kind: 'tool', at: 1000, label: 'Read' },
  { id: 'b', kind: 'search', at: 5000, label: 'Find' },
  { id: 'c', kind: 'write', at: 9000, label: 'Edit' },
]
const pulse = (props: Partial<RunPulseProps> = {}) => (
  <I18nProvider lang="en">
    <RunPulse events={events} now={30000} {...props} />
  </I18nProvider>
)

test('uses the median interval and stalls only above the threshold', () => {
  expect(deriveRunPulse([], 99999).stalled).toBe(false)
  expect(deriveRunPulse(events, 5000).counts.write).toBe(0)
  expect(deriveRunPulse(events, 21000)).toMatchObject({
    expectedGapMs: 12000,
    gapMs: 12000,
    stalled: false,
    bandStart: 9000,
  })
  expect(deriveRunPulse(events, 21001).stalled).toBe(true)
  expect(deriveRunPulse(events, 30000)).toMatchObject({
    counts: { tool: 1, write: 1, search: 1, think: 0 },
    ratePerMin: 6,
  })
  for (const mode of ['quiet', 'rate-limited', 'retrying', 'stopped', 'waiting', 'done'] as const)
    expect(deriveRunPulse(events, 30000, 10, mode).stalled).toBe(false)
  expect(
    deriveRunPulse(
      events.map((e) => ({ ...e, at: 0 })),
      1,
    ).expectedGapMs,
  ).toBe(10000)
  expect(
    deriveRunPulse(
      events.map((e) => ({ ...e, at: e.at * 20 })),
      200000,
    ).expectedGapMs,
  ).toBe(120000)
})

test('uses this turn without raw tool input or reasoning', () => {
  const turn = latestTurn([
    { id: 'old', revision: 1, kind: 'diff', observedAt: 3 },
    { id: 'user', revision: 1, kind: 'user', observedAt: 10 },
    { id: 'r', revision: 1, kind: 'reasoning', text: 'private', observedAt: 40 },
    {
      id: 's',
      revision: 1,
      kind: 'tool',
      tool: { name: 'Grep', input: 'private', state: 'completed' },
      observedAt: 20,
    },
    { id: 'w', revision: 1, kind: 'diff', observedAt: 30 },
  ])
  expect(turn?.events.map((e) => [e.kind, e.at])).toEqual([
    ['search', 10],
    ['write', 20],
    ['think', 30],
  ])
  expect(JSON.stringify(turn?.events)).not.toContain('private')
})

test('navigates the event history and only runs explicit actions', () => {
  const onSelect = vi.fn(),
    onNudge = vi.fn(),
    onStop = vi.fn()
  const { container } = render(pulse({ onSelect, onNudge, onStop }))
  const tape = screen.getByRole('group')
  expect(document.getElementById(tape.getAttribute('aria-describedby')!)?.querySelectorAll('li')).toHaveLength(3)
  for (const [key, id] of [
    ['Home', 'a'],
    ['ArrowRight', 'b'],
    ['End', 'c'],
    ['ArrowLeft', 'b'],
    ['Escape', null],
  ] as const) {
    fireEvent.keyDown(tape, { key })
    expect(onSelect.mock.lastCall?.[0]?.id ?? null).toBe(id)
  }
  fireEvent.click(screen.getByRole('button', { name: /0:01.*Read/ }))
  expect(onSelect).toHaveBeenLastCalledWith(events[0])
  expect(onNudge).not.toHaveBeenCalled()
  expect(container.textContent).toContain('No activity for 21s')
  expect(container.textContent).toContain('Last action: Edit')
  expect(container.textContent).not.toContain('%')
  fireEvent.click(screen.getByText('Ask for an update'))
  fireEvent.click(screen.getByText('Stop'))
  expect(onNudge).toHaveBeenCalledOnce()
  expect(onStop).toHaveBeenCalledOnce()
})

test('distinguishes quiet work, waiting, retry and a policy stop', () => {
  const open = vi.fn(),
    resume = vi.fn()
  const { rerender } = render(pulse({ events: [] }))
  expect(screen.getByText(/No activity yet/)).toBeTruthy()
  rerender(pulse({ status: 'quiet', activity: 'Running checks', onNudge: vi.fn(), onStop: vi.fn() }))
  expect(screen.queryByText('Ask for an update')).toBeNull()
  expect(screen.getByText('Running checks')).toBeTruthy()
  expect(screen.getByText('Stop')).toBeTruthy()
  rerender(pulse({ status: 'waiting', waiting: { question: 'Continue?' }, onOpen: open }))
  fireEvent.click(screen.getByText('Open'))
  expect(open).toHaveBeenCalledOnce()
  rerender(pulse({ status: 'retrying', retry: { attempt: 2, of: 3, cause: 'Offline' } }))
  expect(screen.getByText(/Attempt 2 of 3.*Offline/)).toBeTruthy()
  rerender(pulse({ status: 'stopped', stop: { by: 'policy', cause: 'Restricted' }, onResume: resume }))
  expect(screen.queryByText('Resume')).toBeNull()
  rerender(
    pulse({ status: 'stopped', stop: { by: 'you', cause: 'Interrupted', kept: 'Files kept' }, onResume: resume }),
  )
  fireEvent.click(screen.getByText('Resume'))
  expect(resume).toHaveBeenCalledOnce()
  rerender(pulse({ status: 'done', onStop: vi.fn() }))
  expect(screen.getByRole('status').textContent).toBe('Completed')
  expect(screen.queryByText('Stop')).toBeNull()
})

test('movement and countdown do not announce every second', () => {
  vi.useFakeTimers()
  vi.setSystemTime(10000)
  onTestFinished(() => {
    vi.useRealTimers()
  })
  function Clock() {
    return pulse({ status: 'rate-limited', limit: { label: '3 PM', resumesAt: 70000 }, now: useTurnClock() })
  }
  const { unmount } = render(<Clock />)
  const tick = screen.getByRole('button', { name: /0:01.*Read/ })
  const before = tick.style.right
  const live = screen.getByRole('status')
  expect(screen.getByText(/3 PM.*1:00/)).toBeTruthy()
  act(() => vi.advanceTimersByTime(1000))
  expect(tick.style.right).not.toBe(before)
  expect(screen.getByText(/3 PM.*0:59/)).toBeTruthy()
  expect(live.textContent).toBe('Usage limit reached')
  act(() => vi.advanceTimersByTime(91000))
  expect(tick.isConnected).toBe(false)
  unmount()
})
