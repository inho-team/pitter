import { fireEvent, render, screen, waitFor, act } from '@testing-library/react'
import { expect, test } from 'vitest'
import { MaintenanceCards } from '../src/agent/MaintenanceCards.js'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

test('opens a model-specific editable review without creating a session or modifying content', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await store.refreshTree('h1')
  const place = { hostId: 'h1', worktreeId: 'wt-main' }
  fake.emit({
    v: 1,
    type: 'maintenance.changed',
    state: {
      folders: ['/bots/a'],
      memories: [],
      models: [{ id: 'gpt-test', family: 'gpt', firstSeenAt: 1, lastSeenAt: 1, status: 'new', agent: 'codex', place }],
    },
  })
  render(<MaintenanceCards store={store} />)
  fireEvent.click(screen.getByText('Open review chat'))
  const request = fake.sent.find((m) => m.type === 'maintenance.action')
  expect(request).toMatchObject({ action: 'later', id: 'gpt-test' })
  act(() => fake.emit({ v: 1, type: 'agent.done', reqId: request!.reqId }))
  await waitFor(() =>
    expect(store.get().tabs.at(-1)).toMatchObject({ ...place, model: 'gpt-test', permissionMode: 'ask' }),
  )
  const tab = store.get().tabs.at(-1)
  if (tab?.kind !== 'agent') throw new Error('No review tab')
  const text = store.takeAgentQuote(tab)
  for (const target of [
    'gpt-test',
    'pitter-team',
    'handoff',
    '/bots/a/AGENTS.md',
    '/bots/a/MEMORY.md',
    'proposed diff',
  ])
    expect(text).toContain(target)
  expect(fake.sent.some((m) => m.type === 'agent.create')).toBe(false)
})
