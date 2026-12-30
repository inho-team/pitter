import { ArchiveLink, ArchiveReview } from '../src/worktree/ArchiveReview.js'
import { emptyChannels, type ChannelRun, type Ticket, type WorkflowRun } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { archiveCandidates } from '../src/worktree/archive-candidates.js'
import { TidyTool } from '../src/worktree/TidyTool.js'
import { connectedHost, fakeClient, safeRemoval } from './fake-client.js'

const hosts = [connectedHost()]
const ref = { hostId: 'h1', worktreeId: 'topic' }
const tree = { id: 'topic', branch: 'topic', displayName: 'Topic', isMain: false, terminals: [] }
const trees = {
  h1: [
    {
      id: 'repo',
      name: 'Project',
      worktrees: [tree, { ...tree, id: 'main', isMain: true }, { ...tree, id: 'fav', pinned: true as const }],
    },
  ],
}
const done: Ticket = {
  id: 't',
  number: 7,
  title: 'Result',
  body: '',
  assigneeId: null,
  status: 'done',
  tag: '',
  link: '',
  order: 0,
  createdAt: 1,
  updatedAt: 2,
  workspace: ref,
}
const message = {
  id: 'm',
  roomId: 'room',
  threadId: 'thread',
  author: null,
  name: 'User',
  text: 'request',
  at: 1,
  targets: [],
}
const run: ChannelRun = { id: 'r', messageId: 'm', origin: 'room', memberId: 'bot', ref, state: 'done' }
const channels = { ...emptyChannels(), messages: [message], runs: [run] }
const snapshot = { trees, tickets: [done], runs: [] }

beforeEach(() => localStorage.clear())

test('only current connected project worktrees are candidates, even with the same ID on another host', () => {
  for (const workspace of [
    { ...ref, hostId: 'other' },
    ...['main', 'fav', 'gone'].map((worktreeId) => ({ ...ref, worktreeId })),
  ]) {
    expect(archiveCandidates(hosts, { ...snapshot, tickets: [{ ...done, workspace }] }).size).toBe(0)
  }
  expect(archiveCandidates([], snapshot).size).toBe(0)
  expect(archiveCandidates(hosts, { ...snapshot, tickets: [{ ...done, status: 'progress' }] }, channels).size).toBe(0)
})

test('deduplicates completed workers and replies, and holds back the whole thread while a reply is running', () => {
  const worker = { id: 'w', agent: 'bot', sessionId: 's', title: 'Build', state: 'done' as const, ...ref }
  const reply = { ...run, id: 'r2', messageId: 'm2', ref: null, workers: [worker] }
  const data = { ...channels, messages: [message, { ...message, id: 'm2' }], runs: [run, reply] }
  expect([...archiveCandidates(hosts, snapshot, data).values()]).toEqual([
    { location: 'MacBook / Project / Topic', tickets: ['PIT-7'], threads: [JSON.stringify(['room', 'thread'])] },
  ])
  expect(
    archiveCandidates(hosts, snapshot, { ...data, runs: [run, { ...reply, state: 'running', workers: [] }] }).size,
  ).toBe(0)
  expect(archiveCandidates(hosts, { ...snapshot, tickets: [] }, { ...data, runs: [reply] }).size).toBe(1)
})

const workflow = {
  id: 'wf-run',
  workflowId: 'review',
  number: 1,
  ticketId: null,
  trigger: 'Review',
  status: 'running',
  startedAt: 3,
  steps: {},
  space: ref,
} satisfies WorkflowRun

test.each(['running', 'waiting'] as const)('holds back completed work during a separate %s workflow', (status) => {
  const active = { ...workflow, status }
  const candidates = (run: WorkflowRun) => archiveCandidates(hosts, { ...snapshot, runs: [run] }, channels)
  expect(candidates(active).size).toBe(0)
  expect(candidates({ ...active, space: { ...ref, hostId: 'other' } }).size).toBe(1)
  expect(candidates({ ...active, status: 'done' }).size).toBe(1)
})

test('checks the actual session and task folders when they differ from the workflow default', () => {
  const other = { ...workflow, space: { ...ref, worktreeId: 'other' } }
  const session = { ...ref, sessionId: 's', memberId: 'bot', nodeId: 'review' }
  const graph: WorkflowRun = { ...other, sessions: [session], steps: { review: 'running' } }
  const task = { ...ref, id: 'review', title: 'Review', prompt: 'Check', dependsOn: [], state: 'working' as const }
  const dag: WorkflowRun = {
    ...other,
    kind: 'dag',
    brief: 'Check',
    phase: 'tasks',
    tasks: [task],
    waves: [[task.id]],
    verify: true,
  }
  for (const active of [graph, dag]) {
    expect(archiveCandidates(hosts, { ...snapshot, tickets: [], runs: [active] }, channels).size).toBe(0)
  }
})

async function show(merged: boolean) {
  const fake = fakeClient({ hosts, trees })
  const check = vi.fn(async () => safeRemoval)
  fake.client.worktrees.checkRemoval = check
  fake.client.worktrees.merged = async () =>
    merged ? [{ worktreeId: 'topic', name: 'Topic', repo: 'Project', branch: 'topic' }] : []
  const store = createPitterStore(fake.client)
  store.start()
  await waitFor(() => expect(store.get().trees.h1).toHaveLength(1))
  render(
    <I18nProvider lang="en">
      <TidyTool store={store} hosts={hosts} />
    </I18nProvider>,
  )
  await act(async () => fake.emit({ v: 1, type: 'tickets.changed', tickets: [done] }))
  await screen.findByText(/Completed work/)
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  expect(screen.getByText('PIT-7')).toBeTruthy()
  return { fake, check }
}

test('live ticket completion is review-only without a merge, and reopening removes the suggestion', async () => {
  const { fake, check } = await show(false)
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(check).not.toHaveBeenCalled()
  act(() => fake.emit({ v: 1, type: 'tickets.changed', tickets: [{ ...done, status: 'review' }] }))
  expect(screen.queryByText('PIT-7')).toBeNull()
  expect(fake.worktrees.removals).toEqual([])
})

test('even a clean merged candidate requires explicit selection and confirmation', async () => {
  const { fake } = await show(true)
  const box = screen.getByRole<HTMLInputElement>('checkbox', { name: /Archive candidate/ })
  await waitFor(() => expect(box.disabled).toBe(false))
  expect(box.checked).toBe(false)
  fireEvent.click(box)
  expect(screen.getByRole('button', { name: 'Tidy up 1' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(fake.worktrees.removals).toEqual([])
})

test('a completed thread prompts immediately and Later does not hide a subsequent merge', async () => {
  const fake = fakeClient({ hosts, trees })
  const store = createPitterStore(fake.client)
  store.start()
  await waitFor(() => expect(store.get().trees.h1).toHaveLength(1))
  fake.client.worktrees.merged = async () => []
  const tool = (state: ChannelRun['state']) => (
    <I18nProvider lang="ko">
      <TidyTool store={store} hosts={hosts} channels={{ ...channels, runs: [{ ...run, state }] }} />
    </I18nProvider>
  )
  const view = render(tool('running'))
  expect(screen.queryByRole('status')).toBeNull()
  view.rerender(tool('done'))
  fireEvent.click(screen.getByRole('button', { name: '살펴보기' }))
  expect(screen.getByText('완료한 스레드 1개')).toBeTruthy()
  expect(screen.getByText('MacBook / Project / Topic')).toBeTruthy()
  view.unmount()
  const later = render(tool('done'))
  expect(screen.queryByRole('status')).toBeNull()
  later.unmount()
  fake.client.worktrees.merged = async () => [{ worktreeId: 'topic', name: 'Topic', repo: 'Project', branch: 'topic' }]
  render(tool('done'))
  await screen.findByRole('status')
  expect(screen.getByRole('button', { name: '병합된 작업 정리' }).textContent).toBe('1')
  expect(fake.worktrees.removals).toEqual([])
})

test('review links match only the owning room, thread and ticket and respect the ticket save guard', () => {
  const review = vi.fn()
  const afterSave = vi.fn<(go: () => void) => void>()
  const archive = archiveCandidates(hosts, snapshot, channels)
  render(
    <I18nProvider lang="en">
      <ArchiveReview value={{ archive, review }}>
        <ArchiveLink thread={message} />
        <ArchiveLink thread={{ ...message, roomId: 'other' }} />
        <ArchiveLink thread={{ ...message, threadId: 'another' }} />
        <ArchiveLink ticket={done} afterSave={afterSave} />
        <ArchiveLink ticket={{ ...done, number: 8 }} afterSave={afterSave} />
      </ArchiveReview>
    </I18nProvider>,
  )
  const buttons = screen.getAllByRole('button', { name: /Archive candidate/ })
  expect(buttons).toHaveLength(2)
  fireEvent.click(buttons[0]!)
  expect(review).toHaveBeenCalledTimes(1)
  fireEvent.click(buttons[1]!)
  expect(afterSave).toHaveBeenCalledWith(review)
  expect(review).toHaveBeenCalledTimes(1)
})
