import { emptyChannels, type WorkflowRun, type Workflow, type WorkCard } from '@pitter/protocol'
import { act, render, screen, within, fireEvent } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { mockTeams, mockTickets } from '../src/api/mock/teams.js'
import { createPitterStore, usePitter } from '../src/api/store.js'
import { RoomView } from '../src/chrome/RoomView.js'
import { roomAt, useRooms } from '../src/chrome/rooms.js'
import { TicketRuns } from '../src/ticket/TicketRuns.js'
import { WorkPane } from '../src/work/WorkPane.js'
import { RequestChannels } from '../src/workflow/request-runs.js'
import { RunsBar } from '../src/workflow/RunsBar.js'
import { fakeClient, connectedHost } from './fake-client.js'

test('one request across four surfaces, stale channel polls and socket reconnects', async () => {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const member = mockTeams().members[0]!
  const thread = { roomId: 'dm:' + member.id, threadId: 'question' }
  const space = { hostId: 'h1', worktreeId: 'tree' }
  const ticket = { ...mockTickets()[0]!, thread, workspace: space }
  const session = { ...space, sessionId: 'agent-session', memberId: member.id, nodeId: 'edit' }
  const workflow: Workflow = {
    id: 'flow',
    ownerId: member.id,
    scope: 'member',
    name: 'Edit files',
    on: true,
    updatedAt: 1,
    nodes: [],
    edges: [],
  }
  const request = {
    id: 'request',
    workflowId: workflow.id,
    number: 3,
    trigger: 'Chat',
    ticketId: null,
    startedAt: 1,
    space,
  }
  const data = emptyChannels()
  data.revision = 1
  data.messages.push({
    ...thread,
    id: thread.threadId,
    author: null,
    name: 'User',
    text: 'Edit files',
    targets: [member.id],
    at: 1,
  })
  data.runs.push({
    id: 'job',
    messageId: thread.threadId,
    origin: thread.threadId,
    memberId: member.id,
    state: 'running',
    ref: space,
    flow: { id: workflow.id, runId: request.id, name: workflow.name, number: 3, step: 'Edit', posted: 0 },
  })
  fake.client.channels.list = vi.fn(async () => structuredClone(data))
  let disconnect = () => {}
  fake.client.onDisconnect = (cb) => {
    disconnect = cb
    return () => {}
  }
  const store = createPitterStore(fake.client)
  store.start()
  const editor = vi.fn()
  function Views() {
    const shared = useRooms(store)
    return (
      <RequestChannels.Provider value={shared.data}>
        <div data-testid="channel">
          <RoomView
            rooms={roomAt(shared, thread.roomId)}
            members={[member]}
            teams={[]}
            workflows={[workflow]}
            spaces={[]}
            dmLocations={{ get: () => undefined, choose: vi.fn() }}
            selected={undefined}
            choose={vi.fn()}
            openSession={vi.fn()}
            store={store}
            openProcess={editor}
            configureRoom={vi.fn()}
            editMember={vi.fn()}
            openRoom={vi.fn()}
            skills={async () => []}
            reader={{ files: vi.fn(), visual: vi.fn() }}
            tools={{ list: vi.fn(), files: vi.fn(), act: vi.fn() }}
          />
        </div>
        <div data-testid="ticket">
          <TicketRuns store={store} ticketId={ticket.id} afterSave={(go) => go()} />
        </div>
        <div data-testid="work">
          <WorkPane store={store} owners={new Map()} onChat={vi.fn()} onVideo={vi.fn()} />
        </div>
        <Bar />
      </RequestChannels.Provider>
    )
  }
  function Bar() {
    const runs = usePitter(store, (s) => s.runs)
    return (
      <div data-testid="workflow">
        <RunsBar
          nodes={[]}
          runs={runs}
          selected={request.id}
          onSelect={vi.fn()}
          onCancel={vi.fn()}
          onDecide={vi.fn()}
        />
      </div>
    )
  }
  render(<Views />)
  await screen.findByText(/Edit files #3/)
  const push = (status: WorkflowRun['status'], queued: boolean, state?: WorkCard['state']) =>
    act(() => {
      const run: WorkflowRun = {
        ...request,
        status,
        steps: { edit: status === 'done' ? 'done' : status === 'waiting' ? 'waiting' : 'running' },
        ...(queued ? { queued: true } : { sessions: [session] }),
        ...(status === 'done' ? { endedAt: 8 } : {}),
      }
      fake.emit({ v: 1, type: 'tickets.changed', tickets: [ticket] })
      fake.emit({ v: 1, type: 'workflows.changed', workflows: [workflow], runs: [run] })
      if (state)
        fake.emit({
          v: 1,
          type: 'agents.changed',
          hostId: space.hostId,
          sessions: [
            {
              ...session,
              status: state === 'done' ? 'idle' : state === 'attention' ? 'attention' : 'working',
              agent: 'claude',
              title: 'Edit files',
              updatedAt: 8,
            },
          ],
          available: [],
        })
      fake.emit({
        v: 1,
        type: 'work.changed',
        cards: state ? [{ hostId: space.hostId, sessionId: session.sessionId, state, files: [], fileCount: 0 }] : [],
      })
    })
  const text = (id: string) => screen.getByTestId(id).textContent
  const check = (floor: string, channel: string, flow: string) => {
    expect(text('ticket')).toContain('Edit files · #3 · ' + flow)
    expect(text('channel')).toContain('Edit files #3 · ' + channel)
    expect(text('workflow')).toContain(flow)
    if (floor === 'Done' || floor === 'Needs you') expect(text('work')).not.toContain('Started working.')
    if (floor === 'Done') expect(screen.getByTestId('work').querySelector('.work-body')).toBeNull()
    if (floor === 'Queued') expect(text('work')).toContain('Queued')
    else expect(screen.getByTestId('work').querySelector('.work-state')?.textContent).toBe(floor)
  }
  push('waiting', true)
  check('Queued', 'Queued', 'Queued')
  const queue = within(screen.getByTestId('work')).getByRole('button', { name: /Edit files.*#3/ })
  fireEvent.click(queue)
  expect(store.get().editor).toMatchObject({ workflowId: workflow.id, runId: request.id })
  expect(text('work')).not.toContain('No agents')
  data.revision++
  data.sessions.push({ ...session, ...thread, agent: member.engine, workflowRun: request.id })
  data.runs[0]!.sessionId = session.sessionId
  const reconnect = async () => {
    act(() => disconnect())
    await act(async () => fake.reconnect())
  }
  await reconnect()
  push('running', false, 'working')
  check('Working', 'Running', 'In progress')
  push('waiting', false, 'attention')
  check('Needs you', 'Needs you', 'Needs you')
  expect(text('work')).not.toContain('Queued')
  push('running', false, 'working')
  push('done', false, 'done')
  check('Done', 'Done', 'Done')
  await reconnect()
  push('done', false, 'done')
  check('Done', 'Done', 'Done')
  expect(within(screen.getByTestId('ticket')).getAllByRole('button')).toHaveLength(1)
  expect(within(screen.getByTestId('work')).getAllByRole('listitem')).toHaveLength(1)
  expect(fake.sent.filter((m) => m.type === 'work.watch' && m.on)).toHaveLength(3)
  expect(vi.mocked(fake.client.channels.list).mock.calls.length).toBeGreaterThanOrEqual(3)
})
