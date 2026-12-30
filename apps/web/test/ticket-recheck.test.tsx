import { emptyChannels, type ChannelRun, type Workflow } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, onTestFinished, test, vi } from 'vitest'
import { reviewWorkflow as workflow } from '../src/api/mock-work.js'
import { mockTeams } from '../src/api/mock/teams.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { TicketThread } from '../src/mobile/TicketThread.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const thread = { roomId: 'dm:m1', threadId: 'root' }
const ref = { hostId: 'h1', worktreeId: 'wt-main' }
const flow = { id: workflow.id, name: workflow.name, runId: 'r1', number: 1, posted: 0, step: '' }
const review = 'Request another review'
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

async function setup(over: Partial<ChannelRun> = {}) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  fake.teams.members = mockTeams().members
  const data = emptyChannels()
  data.messages = ['root', 'reply'].map((id) => ({
    ...thread,
    id,
    text: id,
    at: 1,
    targets: ['m1'],
    author: null,
    name: '',
  }))
  data.runs = [
    {
      id: 'job',
      messageId: 'root',
      origin: '',
      memberId: 'm1',
      ref,
      state: 'done',
      ...(over.choices ? {} : { flow }),
      ...over,
    },
  ]
  fake.client.channels.list = async () => data
  const send = vi.fn(async () => data)
  fake.client.channels.act = send
  const store = createPitterStore(fake.client)
  const stop = store.start()
  onTestFinished(() => {
    stop()
  })
  const update = (workflows: Workflow[]) =>
    act(() => fake.emit({ v: 1, type: 'workflows.changed', workflows, runs: [] }))
  render(
    <I18nProvider lang="en">
      <TicketThread store={store} thread={thread} back={() => {}} />
    </I18nProvider>,
  )
  await screen.findByText('root')
  update([workflow])
  return { fake, update, send, store }
}

test.each(['done', 'failed'] as const)(
  'a %s review prepares one command in the original ticket thread',
  async (state) => {
    const { send, store } = await setup({ state })
    const draft = screen.getByLabelText('Message') as HTMLTextAreaElement
    for (const [text, expected] of [
      ['Check this', 'Check this'],
      ['  /재검수 Check this', 'Check this'],
      ['/recheck /재검수 Check this', 'Check this'],
      ['/rechecker notes', '/rechecker notes'],
      ['/recheck Check this', 'Check this'],
    ]) {
      fireEvent.change(draft, { target: { value: text } })
      fireEvent.click(button(review))
      fireEvent.click(button(review))
      expect(draft.value).toBe('/recheck ' + expected)
      expect(document.activeElement).toBe(draft)
    }
    expect(send).not.toHaveBeenCalled()
    expect(button('Release #1 · ' + (state === 'done' ? 'Done' : 'Failed')).disabled).toBe(true)
    expect(store.get().editor).toBeNull()
    await act(async () => {
      fireEvent.click(button('Send'))
    })
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'post', ...thread, text: '/recheck Check this' }),
    )
  },
)

test.each([{ state: 'running' }, { ref: null }, { messageId: 'reply' }] as const)(
  'does not offer re-review for an ineligible job %o',
  async (over) => {
    await setup(over)
    expect(screen.queryByRole('button', { name: review })).toBeNull()
  },
)

test('updates review eligibility when the workflow changes without exposing the desktop editor', async () => {
  const { update, send, store } = await setup()
  expect(button(review)).toBeTruthy()
  for (const workflows of [
    [],
    [{ ...workflow, on: false }],
    [{ ...workflow, nodes: [] }],
    [{ ...workflow, chatRule: ' ' }],
    [{ ...workflow, ownerId: 'm2' }],
    [{ ...workflow, nodes: workflow.nodes.slice(1) }],
    [{ ...workflow, edges: [{ id: 'b', from: 'qa', to: 'dev' }] }],
  ]) {
    update(workflows)
    expect(screen.queryByRole('button', { name: review })).toBeNull()
  }
  update([workflow])
  const draft = screen.getByLabelText('Message') as HTMLTextAreaElement
  const value = '/workflow Release change the title'
  fireEvent.change(draft, { target: { value } })
  fireEvent.click(button('Send'))
  await screen.findByRole('alert')
  expect(draft.value).toBe(value)
  expect(store.get().editor).toBeNull()
  expect(send).not.toHaveBeenCalled()
})

const choice = { id: workflow.id, name: 'Check again', work: true, approval: true, updatedAt: workflow.updatedAt }
test('re-review fixes the original folder and waits for that host to reconnect', async () => {
  const { fake, send, update } = await setup({ state: 'waiting', recheck: true, choices: [choice] })
  expect(screen.queryByRole('combobox')).toBeNull()
  const approve = button('Check again · Uses files or tools')
  expect(approve.disabled).toBe(false)
  act(() =>
    fake.emit({
      v: 1,
      type: 'hosts.changed',
      hosts: [connectedHost({ state: 'disconnected', reason: 'offline', retryAt: 1 })],
    }),
  )
  expect(approve.disabled).toBe(true)
  expect(screen.getByText('Reconnect the original folder.')).toBeTruthy()
  fireEvent.click(approve)
  expect(send).not.toHaveBeenCalled()
  await act(async () => {
    fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  })
  for (const list of [[], [{ ...workflow, on: false }], [{ ...workflow, updatedAt: 2 }]]) {
    update(list)
    expect(approve.disabled).toBe(true)
    expect(button('Cancel').disabled).toBe(false)
  }
  update([workflow])
  await act(async () => {
    fireEvent.click(approve)
  })
  expect(send).toHaveBeenCalledExactlyOnceWith({
    kind: 'choose',
    runId: 'job',
    workflowId: workflow.id,
    workspace: ref,
  })
})

test('ordinary workflow choices still allow a different folder', async () => {
  const { send } = await setup({ state: 'waiting', choices: [choice] })
  fireEvent.click(screen.getByText('Change location'))
  const picker = screen.getByRole('combobox')
  fireEvent.change(picker, { target: { value: JSON.stringify(['h1', 'wt-tabs']) } })
  await act(async () => {
    fireEvent.click(button('Check again · Uses files or tools'))
  })
  expect(send).toHaveBeenCalledExactlyOnceWith({
    kind: 'choose',
    runId: 'job',
    workflowId: workflow.id,
    workspace: { hostId: 'h1', worktreeId: 'wt-tabs' },
  })
})
