import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { starter } from '@pitter/protocol'
import { createPitterStore, type AgentTab } from '../src/api/store.js'
import { AgentPane } from '../src/agent/AgentPane.js'
import { TicketDialog } from '../src/ticket/TicketDialog.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await act(async () => {})
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ['codex'] })
  const settings = fake.client.settings
  const templates = vi
    .spyOn(settings, 'templates')
    .mockResolvedValue({ project: { starter_checkpoint: { ...starter('starter_checkpoint'), body: 'Custom pause' } } })
  const refine = vi.spyOn(settings, 'refinePrompt').mockResolvedValue('Fix login.ts and run pnpm test')
  return { store, templates, refine, fake }
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

test('new chat uses scoped paragraphs only on click, refines just the goal and does not send', async () => {
  const { store, templates, refine, fake } = await setup()
  store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  const tab = store.get().tabs[0] as AgentTab
  render(<AgentPane store={store} tab={tab} active />)
  const box = await screen.findByPlaceholderText('Write freely. The agent can organize it.')
  expect(templates).toHaveBeenCalledWith({ host: 'h1', worktree: 'wt-main' })
  expect(box).toHaveProperty('value', '')
  fireEvent.change(box, { target: { value: 'Fix this' } })
  expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', false)
  click('Work to completion')
  expect(box).toHaveProperty('value', 'Fix this\n\n' + starter('starter_autonomy').body)
  click('Pause for review')
  expect(box).toHaveProperty('value', 'Fix this\n\nCustom pause')
  expect(screen.getByText('The agent will pause for your approval before continuing.')).toBeTruthy()
  expect(refine).not.toHaveBeenCalled()
  click('Refine with agent')
  await act(async () => {})
  expect(refine).toHaveBeenCalledExactlyOnceWith({ language: 'en', text: 'Fix this' })
  expect(box).toHaveProperty('value', 'Fix login.ts and run pnpm test\n\nCustom pause')
  click('Pause for review')
  expect(box).toHaveProperty('value', 'Fix login.ts and run pnpm test')
  expect(screen.queryByText('Refine with agent')).toBeNull()
  expect(
    fake.sent.some((m) => m.type === 'agent.create' || m.type === 'agent.send' || m.type === 'agent.approve'),
  ).toBe(false)
})

test('new ticket preserves edits during refinement, dismisses by input and hides a failed action', async () => {
  const { store, refine } = await setup()
  const save = vi.fn(async () => {})
  render(<TicketDialog store={store} members={[]} onSave={save} onDelete={save} onStart={vi.fn()} onClose={vi.fn()} />)
  const box = await screen.findByPlaceholderText('Write freely. The agent can organize it.')
  const type = (value: string) => fireEvent.change(box, { target: { value } })
  type('Fix it')
  click('Dismiss hint')
  expect(screen.getByRole('group', { name: 'How to proceed' })).toBeTruthy()
  click('Pause for review')
  expect((box as HTMLTextAreaElement).value).toMatch(/^Fix it\n\n/)
  expect(screen.queryByText(/--gate/)).toBeNull()
  expect(screen.queryByText('Refine with agent')).toBeNull()
  click('Pause for review')
  type('Fix that')
  const late = Promise.withResolvers<string>()
  refine.mockReturnValueOnce(late.promise)
  click('Refine with agent')
  type('Newer text')
  await act(async () => late.resolve('Old result'))
  expect(box).toHaveProperty('value', 'Newer text')
  click('Refine with agent')
  await act(async () => {})
  expect(box).toHaveProperty('value', 'Fix login.ts and run pnpm test')
  type('One more')
  refine.mockRejectedValueOnce(new Error('offline'))
  click('Refine with agent')
  await act(async () => {})
  expect(screen.queryByText('Refine with agent')).toBeNull()
  expect(box).toHaveProperty('value', 'One more')
  expect(save).not.toHaveBeenCalled()
})
