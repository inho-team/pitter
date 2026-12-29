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
  if (!advanced) fireEvent.click(await screen.findByRole('button', { name: /krill \/ main/ }))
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

async function chat(localChat?: true) {
  const hosts = [connectedHost({ localChat })]
  const fake = fakeClient({ hosts, trees: { h1: sampleTree } })
  fake.client.tickets.delegation = vi.fn()
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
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
  return { fake, snapshot, actions: tabMenuItems(store, tab, (key) => key).map((m) => m.label) }
}

test('local chat hides unsupported mobile actions and keeps the draft while the agent works', async () => {
  const { fake, snapshot, actions } = await chat(true)
  expect(actions).toEqual(['tabs.closeSession'])
  expect(fake.client.tickets.delegation).not.toHaveBeenCalled()
  for (const label of ['Fork in terminal', 'Automatic delegation', 'Hand off to agent'])
    expect(screen.queryByText(label)).toBeNull()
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
