import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { createPitterStore, type AgentTab } from '../src/api/store.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await new Promise((r) => setTimeout(r, 0))
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ['claude', 'codex', 'pi'] })
  const id = store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'codex')
  await store.setPermission(id, 'full-access')
  const pane = (index: number) => (
    <I18nProvider lang="en">
      <AgentPane store={store} tab={store.get().tabs[index] as AgentTab} active />
    </I18nProvider>
  )
  const view = render(pane(0))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Compare this' } })
  click('Compare models')
  await act(async () => {
    for (const request of fake.sent.filter((m) => m.type === 'agent.options')) {
      fake.emit({
        v: 1,
        type: 'agent.optionsResult',
        reqId: request.reqId,
        current: {},
        permissionModes: request.agent === 'pi' ? [] : ['ask'],
        models: ['A', 'B'].map((n) => ({ id: n, label: request.agent + '-' + n, isDefault: false, efforts: [] })),
      })
    }
  })
  return {
    fake,
    store,
    show: (i: number) => view.rerender(pane(i)),
    creates: () => fake.sent.filter((m) => m.type === 'agent.create'),
  }
}
test.each([2, 3])(
  'opens %i fresh split chats only after confirmation and retries just the rejected model',
  async (count) => {
    const { fake, store, show, creates } = await setup()
    expect(screen.queryByText(/pi-A/)).toBeNull()
    for (const name of ['claude-A', 'codex-B', 'codex-A'].slice(0, count))
      fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(name) }))
    expect(screen.getByText(new RegExp(count + ' sessions will use'))).toBeTruthy()
    expect(creates()).toHaveLength(0)
    click('Send to selected models')
    const requests = creates()
    expect(requests).toHaveLength(count)
    expect(requests.map((r) => [r.agent, r.model])).toEqual(
      [
        ['claude', 'A'],
        ['codex', 'B'],
        ['codex', 'A'],
      ].slice(0, count),
    )
    for (const { reqId: _reqId, ...rest } of requests)
      expect(rest).toEqual({
        v: 1,
        type: 'agent.create',
        hostId: 'h1',
        worktreeId: 'wt-main',
        text: 'Compare this',
        agent: expect.any(String),
        model: expect.any(String),
        permissionMode: 'ask',
        pinned: true,
      })
    const tabs = store.get().tabs.slice(1)
    expect(new Set(tabs.map((t) => store.get().groups.of[t.id])).size).toBe(count)
    expect(Object.values(store.get().groups.shown)).toEqual(expect.arrayContaining(tabs.map((t) => t.id)))
    await act(async () => {
      requests.forEach((r, i) =>
        fake.emit(
          i === 1
            ? { v: 1, type: 'error', code: 'rejected', message: 'failed', reqId: r.reqId }
            : { v: 1, type: 'agent.created', reqId: r.reqId, hostId: 'h1', sessionId: 'new' + i },
        ),
      )
    })
    show(1)
    expect(screen.queryByText('Retry this model')).toBeNull()
    show(2)
    click('Retry this model')
    expect(creates()).toHaveLength(count + 1)
    expect(creates().at(-1)).toMatchObject({ agent: 'codex', model: 'B', text: 'Compare this', permissionMode: 'ask' })
    expect(fake.sent.some((m) => m.type === 'agent.approve' || m.type === 'agent.send')).toBe(false)
  },
)

test('rejects invalid model counts and never duplicates a draft with files', async () => {
  const { store, creates } = await setup()
  const ref = { hostId: 'h1', worktreeId: 'wt-main' }
  const a = { agent: 'claude', model: 'A' }
  expect(store.compareModels(ref, [a], 'x')).toBe(false)
  expect(store.compareModels(ref, [a, a], 'x')).toBe(false)
  expect(
    store.compareModels(
      ref,
      ['A', 'B', 'C', 'D'].map((model) => ({ ...a, model })),
      'x',
    ),
  ).toBe(false)
  for (const name of ['claude-A', 'codex-B', 'codex-A'])
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(name) }))
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /claude-B/ }).disabled).toBe(true)
  fireEvent.change(document.querySelector('[data-attach-input]')!, { target: { files: [new File(['data'], 'a.txt')] } })
  click('Send to selected models')
  expect(creates()).toHaveLength(0)
})

test('a lost response does not offer a retry that could duplicate a session', async () => {
  const { fake, store, show, creates } = await setup()
  for (const name of ['claude-A', 'codex-B']) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(name) }))
  click('Send to selected models')
  const request = creates()[0]!
  await act(async () =>
    fake.emit({ v: 1, type: 'error', reqId: request.reqId, code: 'outcome_unknown', message: 'lost' }),
  )
  show(1)
  expect(screen.queryByText('Retry this model')).toBeNull()
  expect(store.retryComparison(store.get().tabs[1]!.id)).toBe(false)
  expect(creates()).toHaveLength(2)
})
