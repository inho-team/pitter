import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, onTestFinished, test, vi } from 'vitest'
import { RunPulse, deriveRunPulse, type RunPulseProps, type PulseEvent } from '../src/agent/RunPulse.js'
import { latestTurn } from '../src/agent/ChatPulse.js'
import { I18nProvider, loadLanguage } from '../src/i18n/index.js'
import type { AgentItem } from '@pitter/protocol'
import { RunCard } from '../src/agent/RunCard.js'
import { runCardModel, type Step } from '../src/agent/run-card-model.js'
import { TurnClock } from '../src/agent/ChatProgress.js'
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

const tools: AgentItem[] = Array.from({ length: 5 }, (_, i) => ({
  kind: 'tool',
  id: 'tool' + i,
  revision: 1,
  observedAt: i * 1000,
  tool: { name: 'Build ' + i, input: '', state: i === 4 ? 'running' : 'completed', output: 'Inspecting files' },
}))
const steps: Step[] = [...runCardModel(tools, true).steps, { id: 'last', label: 'Publish', status: 'pending' }]

test('counts only finished steps and mounts output on demand', async () => {
  const view = render(<RunCard title="Review" steps={steps} status="running" />)
  const bar = screen.getByRole('progressbar')
  expect(bar.getAttribute('aria-valuenow')).toBe('4')
  expect(bar.getAttribute('aria-valuemax')).toBe('6')
  expect(bar.getAttribute('aria-valuetext')).toBe('4 of 6 steps')
  expect(view.container.textContent).not.toContain('%')
  expect(screen.queryByText('Inspecting files')).toBeNull()
  const toggle = screen.getByRole('button', { name: 'Build 4' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  expect(screen.getByText('Inspecting files')).toBeTruthy()
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(toggle)
  expect(screen.queryByText('Inspecting files')).toBeNull()
  await loadLanguage('ko')
  view.rerender(
    <I18nProvider lang="ko">
      <RunCard title="검토" steps={steps} status="running" />
    </I18nProvider>,
  )
  expect(screen.getByText('6단계 중 4단계 완료')).toBeTruthy()
})

test('the host controls the log, pause and resume independently', () => {
  const pause = vi.fn(),
    resume = vi.fn(),
    change = vi.fn()
  const card = (status: 'running' | 'paused', show: boolean) => (
    <RunCard
      title="Review"
      steps={steps}
      status={status}
      linesOpen={show}
      onLinesOpenChange={change}
      onPause={pause}
      onResume={resume}
    />
  )
  const view = render(card('running', false))
  fireEvent.click(screen.getByRole('button', { name: 'Build 4' }))
  expect(change).toHaveBeenCalledWith(true)
  expect(screen.queryByText('Inspecting files')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
  expect(pause).toHaveBeenCalledOnce()
  view.rerender(card('paused', true))
  expect(screen.getByText('Inspecting files')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
  expect(resume).toHaveBeenCalledOnce()
})

test('measures the same call only and preserves its position across updates', () => {
  const first = tools[4]!
  const result = runCardModel(
    [first, tools[0]!, { ...first, revision: 2, observedAt: 6300, tool: { ...first.tool!, state: 'completed' } }],
    true,
  )
  expect(result.steps).toEqual([
    { id: first.id, status: 'done', label: 'Build 4', durationMs: 2300 },
    { id: 'tool0', label: 'Build 0', status: 'done' },
  ])
})

test('pairs each artifact with its own call and the shelf', () => {
  const edit = { path: 'index.ts', added: 3, removed: 1, callId: 'c' }
  const turn = runCardModel(
    [
      { ...tools[0]!, activity: { edits: [edit] } },
      { kind: 'diff', id: 'd', revision: 1, activity: { edits: [{ ...edit, owner: 'c' }] } },
    ],
    true,
  )
  expect(turn.artifacts).toHaveLength(1)
  expect(turn.artifacts[0]?.stepId).toBe('tool0')
  const open = vi.fn()
  render(<RunCard title="Review" {...turn} onOpenArtifact={open} />)
  const chips = screen.getAllByRole('button', { name: /index.ts/ })
  expect(chips).toHaveLength(2)
  expect(chips[0]?.closest('li')).toBeTruthy()
  expect(chips[1]?.closest('li')).toBeNull()
  for (const chip of chips) fireEvent.click(chip)
  expect(open.mock.calls).toEqual([[turn.artifacts[0]], [turn.artifacts[0]]])
})

test('reports the end once independently of the clock and follows keyboard actions', () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const stop = vi.fn(),
    retry = vi.fn()
  const start = Date.now()
  const card = (status: 'running' | 'stopped') => (
    <RunCard title="Review" status={status} steps={steps} onStop={stop} onRetry={retry}>
      <TurnClock start={start} />
    </RunCard>
  )
  const view = render(card('running'))
  const live = screen.getByRole('status')
  const observer = new MutationObserver(() => {})
  observer.observe(live, { childList: true, characterData: true, subtree: true })
  expect(live.textContent).toBe('')
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(stop).toHaveBeenCalledOnce()
  view.rerender(card('stopped'))
  expect(document.activeElement?.className).toBe('run-controls')
  expect(live.textContent).toBe('Stopped')
  expect(observer.takeRecords()).toHaveLength(1)
  act(() => vi.advanceTimersByTime(10000))
  expect(observer.takeRecords()).toHaveLength(0)
  observer.disconnect()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(retry).toHaveBeenCalledOnce()
  view.rerender(card('running'))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop' }))
})

test('authorization controls require a live approval and an explicit action', () => {
  const pending: AgentItem = {
    kind: 'approval',
    approval: { title: 'Allow?', state: 'pending', options: [] },
    id: 'ap',
    revision: 1,
  }
  const turn = runCardModel([...tools, pending], true)
  expect(turn.status).toBe('needs-approval')
  expect(runCardModel([...tools, { ...pending, historical: true }], true).status).toBe('running')
  const approve = vi.fn(),
    deny = vi.fn()
  const view = render(<RunCard title="Review" {...turn} />)
  expect(screen.queryByRole('button', { name: 'Approve once' })).toBeNull()
  view.rerender(<RunCard title="Review" {...turn} onApprove={approve} onDeny={deny} onStop={vi.fn()} />)
  expect(screen.getByRole('alert').textContent).toBe('Waiting for approval')
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
  fireEvent.click(screen.getByText('Approve once'))
  fireEvent.click(screen.getByText('Deny'))
  expect(approve).toHaveBeenCalledOnce()
  expect(deny).toHaveBeenCalledOnce()
})

test.each([
  ['failed', 'failed'],
  ['interrupted', 'stopped'],
  ['completed', 'done'],
])('derives the outcome of %s', (label, status) => {
  const turn = runCardModel([...tools, { kind: 'turn', id: 'result', revision: 1, label }], false)
  expect(turn.status).toBe(status)
  render(<RunCard title="Review" {...turn} onRetry={vi.fn()} />)
  expect(!!screen.queryByRole('button', { name: 'Try again' })).toBe(status !== 'done')
})
