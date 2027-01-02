import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { DesktopApp } from '../src/App.js'
import { AgentPane } from '../src/agent/AgentPane.js'
import { createPitterStore, type AgentTab } from '../src/api/store.js'
import { tabMenuItems } from '../src/chrome/tab-menu.js'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

afterEach(() => {
  localStorage.removeItem('pitter.workspace-list.v1')
  delete window.pitter
  localStorage.removeItem('pitter.advancedMode')
  localStorage.removeItem('pitter.shortcuts.v1')
})

async function project(localChat?: true, advanced = false) {
  localStorage.setItem('pitter.advancedMode', String(advanced))
  window.pitter = { sessionToken: 't', appVersion: '0', platform: 'darwin', openLocalProject: async () => {} }
  localStorage.setItem('pitter.shortcuts.v1', JSON.stringify({ 'tab.newAgent.codex': 'Control+KeyJ' }))
  const hosts = [connectedHost({ localChat })]
  const fake = fakeClient({ hosts, trees: { h1: sampleTree } })
  await fake.client.settings.patch({ nativeChatProviders: { codex: false } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={vi.fn()}>
        <DesktopApp store={store} version="0" renderTab={() => null} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  act(() => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ['codex'] }))
  if (!advanced) {
    fireEvent.click(screen.getByRole('button', { name: 'Workspaces' }))
    fireEvent.click(await screen.findByRole('button', { name: /^krill \/ main/ }))
  }
  fireEvent.click(screen.getByRole('button', { name: 'New tab', ...(advanced ? {} : { expanded: false }) }))
  return { store, fake }
}

test('basic mode launches Codex chat in the selected local project even with a terminal preference', async () => {
  const { store, fake } = await project(true)
  expect(screen.queryByRole('combobox', { name: 'Worktree for new tabs' })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Codex' }))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', agent: 'codex', hostId: 'h1', worktreeId: 'wt-main' })
  expect(fake.sent.some((m) => m.type === 'agent.startTerminal')).toBe(false)
})

test('legacy hosts retain the basic menu without an agent launcher', async () => {
  await project()
  expect(screen.queryByRole('menuitem', { name: /Codex/ })).toBeNull()
})

test('advanced mode on a legacy host keeps the shortcut and terminal launch preference', async () => {
  const { fake } = await project(undefined, true)
  fireEvent.change(screen.getByRole('combobox', { name: 'Worktree for new tabs' }), {
    target: { value: JSON.stringify(['h1', 'wt-main']) },
  })
  const codex = screen.getByRole('menuitem', { name: /Codex/ })
  expect(codex.textContent).toContain('J')
  fireEvent.click(codex)
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.startTerminal', agent: 'codex', worktreeId: 'wt-main' })
})

async function chat(localChat?: true, agent = 'claude') {
  const hosts = [connectedHost({ localChat })]
  const fake = fakeClient({ hosts, trees: { h1: sampleTree } })
  fake.client.tickets.delegation = vi.fn()
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary({ agent })], available: [agent] })
  store.attachAgent('h1', 's1')
  const tab = store.get().tabs[0] as AgentTab
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={vi.fn()}>
        <AgentPane store={store} tab={tab} active mobile />
      </SettingsProvider>
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  const snapshot = (working: boolean, queue = false) =>
    act(() =>
      fake.emit({
        v: 1,
        type: 'agent.snapshot',
        hostId: 'h1',
        sessionId: 's1',
        items: [{ id: 'u', revision: 1, kind: 'user', text: 'Show changes' }],
        working,
        ...(queue ? { queue: { paused: false, messages: [] } } : {}),
      }),
    )
  snapshot(false)
  return { fake, snapshot, store, tab, actions: tabMenuItems(store, tab, (key) => key).map((m) => m.label) }
}

test('local chat offers delegation and handoff while preserving drafts during a turn', async () => {
  const { fake, snapshot, actions } = await chat(true)
  expect(actions).toEqual(['tabs.openInTerminal', 'tabs.closeSession'])
  expect(fake.client.tickets.delegation).toHaveBeenCalledWith('h1', 's1', undefined, true)
  for (const label of ['Fork in terminal', 'Automatic delegation', 'Hand off to agent'])
    expect(screen.getByText(label)).toBeTruthy()
  const handoff = screen.getByRole('button', { name: 'Hand off to agent' })
  expect(handoff.closest('[data-composer]')).toBeTruthy()
  snapshot(true)
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'Next' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
  expect(screen.getByRole('button', { name: /Stop/ })).toBeTruthy()
  snapshot(false)
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', text: 'Next' })
})

test('legacy mobile chat retains terminal and handoff controls', async () => {
  const { actions } = await chat()
  expect(actions).toContain('tabs.openInTerminal')
  for (const label of ['Fork in terminal', 'Automatic delegation', 'Hand off to agent'])
    expect(screen.getByText(label)).toBeTruthy()
})

test('a local session with a queue accepts a follow-up without interrupting the current reply', async () => {
  const { fake, snapshot } = await chat(true)
  snapshot(true, true)
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'Once you finish' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.send', text: 'Once you finish' })
  expect(fake.sent.at(-1)).not.toHaveProperty('immediate')
})

test.each(['claude', 'codex'])('only an idle attached %s chat can continue or fork in a terminal', async (agent) => {
  const { fake, snapshot, store, tab } = await chat(true, agent)
  const open = () => tabMenuItems(store, tab, (k) => k).find((m) => m.label === 'tabs.openInTerminal')!
  expect(open().disabled).toBe(false)
  snapshot(true)
  expect(open().disabled).toBe(true)
  expect(screen.queryByText('Fork in terminal')).toBeNull()
  snapshot(false)
  fireEvent.click(screen.getByText('Fork in terminal'))
  const fork = fake.sent.at(-1)
  if (fork?.type !== 'agent.forkTerminal') throw Error('Missing fork')
  await act(async () =>
    fake.emit({ v: 1, type: 'agent.terminalOpened', reqId: fork.reqId, hostId: 'h1', terminalId: 'forked' }),
  )
  expect(store.get().tabs.at(-1)).toMatchObject({ kind: 'terminal', panes: [{ terminalId: 'forked' }] })
  act(() => {
    open().run()
  })
  expect(fake.sent.at(-1)).toMatchObject({ type: 'agent.terminal', sessionId: 's1' })
})

test('local providers without terminal resume do not offer it', async () => {
  const { actions } = await chat(true, 'antigravity')
  expect(actions).toEqual(['tabs.closeSession'])
  expect(screen.queryByText('Fork in terminal')).toBeNull()
})

test('local questions send the current revision and follow-up suggestions stay editable', async () => {
  const { fake } = await chat(true)
  expect(fake.sent).toContainEqual(expect.objectContaining({ type: 'agent.attach', promptSuggestions: true }))
  const ref = { v: 1, hostId: 'h1', sessionId: 's1' } as const
  act(() =>
    fake.emit({
      ...ref,
      type: 'agent.items',
      removed: [],
      items: [
        {
          kind: 'question',
          id: 'ask',
          revision: 4,
          ask: {
            state: 'pending',
            questions: [
              {
                id: 'q',
                text: 'Pick a color',
                multi: false,
                skippable: false,
                options: [{ id: 'blue', label: 'Blue' }],
              },
            ],
          },
        },
      ],
    }),
  )
  fireEvent.click(screen.getByText('Blue'))
  expect(fake.sent.some((m) => m.type === 'agent.answer')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
  const sent = fake.sent.at(-1)
  if (sent?.type !== 'agent.answer') throw Error('Missing answer')
  expect(sent).toMatchObject({ itemId: 'ask', revision: 4, answers: [{ questionId: 'q', optionIds: ['blue'] }] })
  await act(async () => {
    fake.emit({ v: 1, type: 'agent.done', reqId: sent.reqId })
    fake.emit({
      ...ref,
      type: 'agent.items',
      items: [],
      removed: ['ask'],
      promptSuggestion: { id: 'next', text: 'Review changes' },
    })
  })
  fireEvent.click(screen.getByRole('button', { name: 'Accept suggestion, Review changes' }))
  expect(screen.getByRole('textbox')).toHaveProperty('value', 'Review changes')
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
})

test.each(['darwin', 'win32'] as const)(
  'the %s setup guide uses live local providers and the desktop folder picker',
  async (platform) => {
    const openLocalProject = vi.fn(async () => {})
    window.pitter = { sessionToken: 'test', appVersion: '0', platform, openLocalProject }
    const hosts = [connectedHost({ localChat: true })]
    const fake = fakeClient({ hosts, trees: { h1: [] } })
    const store = createPitterStore(fake.client)
    render(
      <I18nProvider lang="en">
        <SettingsProvider client={fake.client} hosts={hosts} notify={vi.fn()}>
          <DesktopApp store={store} version="0" renderTab={() => null} />
        </SettingsProvider>
      </I18nProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Setup guide' }, { timeout: 8000 }))
    const available = (ids: string[]) =>
      act(() => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ids }))
    available([])
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start a local chat' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLProgressElement>('progressbar', { name: 'Setup progress' }).value).toBe(0)
    const refresh = vi.fn(async () => {
      available(['claude', 'codex', 'antigravity'])
    })
    fake.client.recheckAgents = refresh
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledWith('h1'))
    expect(screen.getByRole<HTMLProgressElement>('progressbar', { name: 'Setup progress' }).value).toBe(1)
    expect(screen.getByText(/Claude Code, Codex, Antigravity/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Start a local chat' }))
    expect(openLocalProject).toHaveBeenCalledOnce()
  },
  15000,
)
