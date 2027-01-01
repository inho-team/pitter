import { applyChannelAction, emptyChannels, type AgentItem, type ApprovalRequest } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { alertThread, pendingRequests } from '../src/chrome/pending-requests.js'
import { resolveNotification } from '../src/pwa/open-space.js'
import { ApprovalInbox } from '../src/agent/ApprovalInbox.js'
import { createPitterStore } from '../src/api/store.js'
import { mockTeams } from '../src/api/mock/teams.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient } from './fake-client.js'

const ref = { hostId: 'h1', sessionId: 's' }
const approval: AgentItem = {
  kind: 'approval',
  id: 'p',
  revision: 3,
  approval: { title: 'Publish report?', state: 'pending', options: [{ id: 'no', label: 'Reject', intent: 'reject' }] },
}
async function setup(workflow = false, direct = false) {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const data = emptyChannels()
  fake.teams.members = mockTeams().members
  const roomId = 'dm:m1'
  for (const id of ['target', 'other']) {
    applyChannelAction(data, { kind: 'post', id, roomId, text: id }, fake.teams.members)
    const run = data.runs.at(-1)!
    run.state = 'waiting'
    if (direct) {
      run.sessionId = ref.sessionId
      data.sessions.push({
        ...ref,
        roomId,
        threadId: id,
        memberId: 'm1',
        agent: 'claude',
        worktreeId: 'home',
        home: true,
      })
    } else if (workflow) run.flow = { id: 'wf', name: 'Release', number: 1, posted: 0, runId: id, step: 'review' }
    else
      run.workers = [
        {
          ...ref,
          sessionId: id === 'target' ? 's' : 'unrelated',
          worktreeId: 'wt',
          id,
          title: 'Worker',
          state: 'working',
          agent: 'claude',
          asks: true,
        },
      ]
  }
  fake.client.channels.list = async () => data
  const store = createPitterStore(fake.client)
  const ui = render(
    <I18nProvider lang="en">
      <ApprovalInbox store={store}>
        <App store={store} version="0" renderTab={() => null} />
      </ApprovalInbox>
    </I18nProvider>,
  )
  await act(async () => store.openRoom(roomId))
  const show = (id?: string) => act(() => store.showThread(store.get().activeTabId!, id))
  const snapshot = (items: AgentItem[], hostId = 'h1') =>
    act(() => fake.emit({ v: 1, type: 'agent.snapshot', ...ref, hostId, items, working: true }))
  return { store, fake, show, snapshot, ui, data }
}

test('an inbox click and a push find the waiting worker by host and session', async () => {
  const { store, data, show, snapshot } = await setup()
  expect(pendingRequests(data, [], []).threads.map((m) => m.id)).toEqual(['target', 'other'])
  expect(alertThread(data, { ...ref, hostId: 'h2' })).toBeUndefined()
  show('other')
  act(() => {
    resolveNotification(store, ref, data)?.()
  })
  snapshot([approval])
  expect(screen.getByText('Publish report?')).toBeTruthy()
  data.runs[1]!.workers![0]!.sessionId = ref.sessionId
  expect(alertThread(data, ref)).toBeUndefined()
})

test('the visible thread shares its worker stream with the session tab and approves only a live revision', async () => {
  const { store, fake, show, snapshot } = await setup()
  const attached = () => fake.sent.filter((m) => m.type === 'agent.attach')
  expect(attached()).toHaveLength(0)
  const sink = { update: vi.fn(), ended: vi.fn() }
  const tab = store.connectAgent('h1', 's', sink)
  snapshot([approval, { ...approval, id: 'old', historical: true }])
  show('target')
  expect(attached()).toMatchObject([ref])
  snapshot([], 'h2')
  fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
  const command = fake.sent.at(-1)
  expect(command).toMatchObject({ ...ref, type: 'agent.approve', itemId: 'p', revision: 3, optionId: 'no' })
  if (command?.type === 'agent.approve' && command.reqId)
    await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId: command.reqId! }))
  snapshot([])
  expect(screen.queryByText('Publish report?')).toBeNull()
  show()
  expect(fake.sent.some((m) => m.type === 'agent.detach')).toBe(false)
  tab.dispose()
  expect(fake.sent.at(-1)).toMatchObject({ ...ref, type: 'agent.detach' })
})

test('a waiting bot shares the stream with a later session tab until the last reader leaves', async () => {
  const { fake, store, show, snapshot } = await setup(false, true)
  show('target')
  snapshot([approval])
  expect(screen.getByText('Publish report?')).toBeTruthy()
  const sink = { update: vi.fn(), ended: vi.fn() }
  const tab = store.connectAgent('h1', 's', sink)
  expect(sink.update).toHaveBeenCalledOnce()
  expect(fake.sent.filter((m) => m.type === 'agent.attach')).toHaveLength(1)
  tab.dispose()
  expect(fake.sent.some((m) => m.type === 'agent.detach')).toBe(false)
  show()
  expect(fake.sent.at(-1)).toMatchObject({ ...ref, type: 'agent.detach' })
})

test('changing threads releases the previous watcher and routes questions to the new worker', async () => {
  const { show, fake, snapshot } = await setup()
  show('target')
  snapshot([approval])
  expect(screen.getByText('Publish report?')).toBeTruthy()
  show('other')
  expect(screen.queryByText('Publish report?')).toBeNull()
  expect(fake.sent).toContainEqual(expect.objectContaining({ ...ref, type: 'agent.detach' }))
  const question: AgentItem = {
    kind: 'question',
    id: 'q',
    revision: 4,
    ask: {
      state: 'pending',
      questions: [
        {
          id: 'choice',
          text: 'Continue?',
          options: [{ id: 'yes', label: 'Continue' }],
          multi: false,
          skippable: false,
        },
      ],
    },
  }
  act(() =>
    fake.emit({ v: 1, type: 'agent.snapshot', hostId: 'h1', sessionId: 'unrelated', items: [question], working: true }),
  )
  fireEvent.click(screen.getByText('Continue'))
  // A docked question waits for the send button, so a stray click never answers it.
  expect(fake.sent.some((m) => m.type === 'agent.answer')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: /답 보내기|Send answer/ }))
  expect(fake.sent.at(-1)).toMatchObject({
    type: 'agent.answer',
    hostId: 'h1',
    sessionId: 'unrelated',
    itemId: 'q',
    revision: 4,
  })
})

test.each([true, false])(
  'only matching approvals move into the thread and return to the inbox on exit (workflow=%s)',
  async (workflow) => {
    const { show, fake, ui, data } = await setup(workflow)
    const link = (id: string) =>
      workflow ? { run: id } : { channelRunId: data.runs.find((r) => r.messageId === id)!.id }
    const r: ApprovalRequest = {
      id: 'request',
      ...link('target'),
      digest: 'before',
      quick: false,
      state: 'pending',
      risk: 'external',
      summary: 'Submit',
      target: 'example.invalid',
      impact: 'Review changes',
      expiresAt: Date.now() + 30000,
    }
    const requests = [r, { ...r, id: 'else', ...link('other'), impact: 'Other request' }]
    act(() => fake.emit({ v: 1, type: 'approvals.changed', requests }))
    show('target')
    expect(screen.getAllByText('Review changes')).toHaveLength(1)
    expect(ui.container.querySelector('.room-log .approval-inbox')?.textContent).toContain('Review changes')
    expect(screen.getByText('Other request').closest('.room-log')).toBeNull()
    show()
    expect(screen.getByText('Review changes').closest('.room-log')).toBeNull()
  },
)

test.each([false, true])(
  'approval survives thread remount with shared session=%s and unlocks on failure',
  async (shared) => {
    const { store, fake, show, snapshot } = await setup()
    const tab = shared ? store.connectAgent('h1', 's', { update: vi.fn(), ended: vi.fn() }) : undefined
    const commands = () => fake.sent.filter((m) => m.type === 'agent.approve')
    const reject = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Reject' })
    show('target')
    snapshot([approval])
    fireEvent.click(reject())
    const first = commands()[0]!
    show('other')
    show('target')
    if (!shared) snapshot([approval])
    fireEvent.click(reject())
    expect(commands()).toHaveLength(1)
    expect(reject().disabled).toBe(true)
    await act(async () =>
      fake.emit({ v: 1, type: 'error', reqId: first.reqId!, code: 'rejected', message: 'Try again' }),
    )
    expect(reject().disabled).toBe(false)
    fireEvent.click(reject())
    expect(commands()).toHaveLength(2)
    expect(commands()[1]!.reqId).not.toBe(first.reqId)
    await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId: commands()[1]!.reqId! }))
    tab?.dispose()
  },
)
