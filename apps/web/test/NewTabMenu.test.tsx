import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { startAgents } from '../src/terminal/start-agents.js'
import { expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { NewTabMenu } from '../src/terminal/NewTabMenu.js'
import { installBridge, removeBridge } from './browser-bridge.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('only Terminal item is enabled', () => {
  render(
    <I18nProvider lang="en">
      <NewTabMenu onTerminal={() => {}} />
    </I18nProvider>,
  )
  const items = screen.getAllByRole('menuitem')
  expect(
    items
      .filter((i) => !i.hasAttribute('disabled') && i.getAttribute('aria-disabled') !== 'true')
      .map((i) => i.textContent),
  ).toEqual([expect.stringContaining('Terminal')])
  expect(items.length).toBeGreaterThan(1)
})

test('shows the work views and reports the chosen one', () => {
  const onView = vi.fn()
  render(
    <I18nProvider lang="ko">
      <NewTabMenu onTerminal={() => {}} onView={onView} />
    </I18nProvider>,
  )
  for (const name of ['작업 현장', '칸반 보드', '일정', '메일', '영상', '지식'])
    fireEvent.click(screen.getByRole('menuitem', { name }))
  expect(onView.mock.calls.flat()).toEqual(['work', 'board', 'calendar', 'mail', 'videos', 'knowledge'])
})

test('menu closes and new tab becomes active', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={(tab) => <div data-testid={`body-${tab.id}`} />} />
    </I18nProvider>,
  )
  await flush()
  store.attachTerminal('h1', 'term-1', 'zsh')
  await flush()
  store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' })
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  expect(screen.getByRole('menuitem', { name: /Terminal/ }).hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByRole('combobox', { name: 'Worktree for new tabs' }), {
    target: { value: JSON.stringify(['h1', 'wt-tabs']) },
  })
  fireEvent.click(screen.getByRole('menuitem', { name: /Terminal/ }))
  expect(screen.queryByRole('menu')).toBeNull()
  const open = fake.sent.find((m) => m.type === 'terminal.open') as { reqId: string; worktreeId: string }
  expect(open.worktreeId).toBe('wt-tabs')
  await act(async () => {
    fake.emit({ v: 1, type: 'terminal.opened', reqId: open.reqId, hostId: 'h1', terminalId: 'term-9' })
  })
  await flush()
  const s = store.get()
  expect(s.tabs).toHaveLength(2)
  expect(s.activeTabId).toBe(s.tabs[1]!.id)
  const centerTabs = [...document.querySelectorAll('[data-tab] [role="tab"]')]
  expect(centerTabs.map((e) => e.getAttribute('aria-selected'))).toEqual(['false', 'true'])
})

test('start agent opens an agent tab on the selected worktree', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ['codex', 'claude', 'opencode'] })
  })
  store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' })
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  expect(screen.queryByRole('menuitem', { name: /Codex/ })).toBeNull()
  fireEvent.change(screen.getByRole('combobox', { name: 'Worktree for new tabs' }), {
    target: { value: JSON.stringify(['h1', 'wt-tabs']) },
  })
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  const names = screen.getAllByRole('menuitem').map((i) => i.textContent)
  expect(names).toEqual(
    expect.arrayContaining([expect.stringContaining('Claude Code'), expect.stringContaining('Codex')]),
  )
  expect(names.some((n) => n?.includes('Gemini'))).toBe(false)
  fireEvent.click(screen.getByRole('menuitem', { name: /Codex/ }))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', agent: 'codex', worktreeId: 'wt-tabs' })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  expect(screen.queryByRole('menuitem', { name: /opencode/i })).toBeNull()
  fireEvent.click(screen.getByText('Show 1 hidden agent'))
  fireEvent.click(screen.getByRole('menuitem', { name: /opencode/i }))
  expect(store.get().tabs[1]).toMatchObject({ kind: 'agent', agent: 'opencode', worktreeId: 'wt-tabs' })
  expect(screen.queryByRole('menu')).toBeNull()
})

test('Browser는 데스크톱 앱에서만 켜지고 새 탭을 연다', async () => {
  const open = async () => {
    const fake = fakeClient({ hosts: [connectedHost()] })
    const r = render(
      <I18nProvider lang="en">
        <App store={createPitterStore(fake.client)} version="0" renderTab={() => null} />
      </I18nProvider>,
    )
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
    const item = screen.getByRole('menuitem', { name: /Browser/ }) as HTMLButtonElement
    return { fake, item, r }
  }
  const web = await open()
  expect(web.item.disabled).toBe(true)
  expect(web.item.title).toBe('Available in the Pitter app on your computer')
  web.r.unmount()
  installBridge()
  const desktop = await open()
  await act(async () => fireEvent.click(desktop.item))
  expect(desktop.fake.browserCalls).toEqual(['open about:blank'])
  expect(screen.queryByRole('menu')).toBeNull()
  removeBridge()
})

test('메뉴에서 워크트리를 고르고 에이전트를 시작한다', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="ko">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ['claude'] })
  })
  fireEvent.click(screen.getByRole('button', { name: '새 탭' }))
  // 워크트리를 고르기 전에는 에이전트가 없다고 하지 않는다.
  expect(screen.queryByText(/에이전트가 없어요/)).toBeNull()
  expect(screen.queryByRole('menuitem', { name: /Claude Code/ })).toBeNull()
  const pick = screen.getByLabelText<HTMLSelectElement>('새 탭을 열 워크트리')
  fireEvent.change(pick, { target: { value: JSON.stringify(['h1', 'wt-main']) } })
  expect(screen.getByText('위치: krill · main')).toBeTruthy()
  expect(screen.queryByLabelText('새 탭을 열 워크트리')).toBeNull()
  const change = screen.getByRole('button', { name: '변경' })
  expect(change.getAttribute('aria-expanded')).toBe('false')
  const user = userEvent.setup()
  change.focus()
  await user.keyboard('{Enter}')
  expect(change.getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(screen.getByLabelText('새 탭을 열 워크트리'))
  await user.keyboard('{Escape}')
  expect(document.activeElement).toBe(change)
  expect(screen.queryByLabelText('새 탭을 열 워크트리')).toBeNull()
  await user.keyboard(' ')
  fireEvent.change(screen.getByLabelText('새 탭을 열 워크트리'), {
    target: { value: JSON.stringify(['h1', 'wt-tabs']) },
  })
  expect(store.get().selectedWorktree).toEqual({ hostId: 'h1', worktreeId: 'wt-tabs' })
  expect(screen.getByText('위치: krill · feat/desktop-tabs')).toBeTruthy()
  expect(screen.queryByLabelText('새 탭을 열 워크트리')).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: /Claude Code/ }))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', agent: 'claude', worktreeId: 'wt-tabs' })
})

test('워크트리가 하나이면 위치만 표시한다', () => {
  const space = { hostId: 'h1', worktreeId: 'wt-main', label: 'Mac · krill · main', location: 'krill · main' }
  render(
    <I18nProvider lang="en">
      <NewTabMenu onTerminal={() => {}} spaces={[space]} space={space} onSpace={() => {}} />
    </I18nProvider>,
  )
  expect(screen.getByText('Location: krill · main').title).toBe(space.label)
  expect(screen.queryByRole('button', { name: 'Change' })).toBeNull()
  expect(screen.queryByRole('combobox')).toBeNull()
})

test('새 탭 메뉴에는 채팅이 없고 빠른 이동에서 검색하고 연다', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="ko">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  const sessions = Array.from({ length: 6 }, (_, i) => summary({ sessionId: `s${i}`, title: `작업 기록 ${i}` }))
  act(() => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions, available: ['claude'] }))
  fireEvent.click(screen.getByRole('button', { name: '새 탭' }))
  const menu = within(screen.getByRole('menu'))
  expect(menu.queryByText('열려 있는 채팅')).toBeNull()
  expect(menu.queryByRole('searchbox')).toBeNull()
  expect(menu.queryByText(/작업 기록/)).toBeNull()
  fireEvent.keyDown(window, { key: 'Escape' })
  const mac = navigator.platform.startsWith('Mac')
  fireEvent.keyDown(document.body, { code: 'KeyK', key: 'k', metaKey: mac, ctrlKey: !mac, shiftKey: !mac })
  const search = screen.getByRole('combobox', { name: '빠른 이동' })
  fireEvent.change(search, { target: { value: '작업 기록 5' } })
  fireEvent.click(screen.getByRole('option', { name: /작업 기록 5/ }))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', sessionId: 's5' })
})

test('a retired agent stays in history but cannot be started on an older host', async () => {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  fake.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [summary({ agent: 'gemini' })],
    available: ['gemini', 'antigravity', 'codex'],
  })
  expect(store.get().agentsAvailable.h1).toEqual(['antigravity', 'codex'])
  expect(store.get().agents.h1?.[0]?.agent).toBe('gemini')
})

test('automatic visibility and overrides stay within the selected device', () => {
  const available = ['z', 'gemini', 'antigravity', 'codex', 'claude', 'z', 'a', 'bad id', 'constructor']
  const automatic = { order: [], hidden: [] }
  expect(startAgents(available, automatic, ['z', 'gemini', 'missing'])).toMatchObject({
    visible: ['claude', 'codex', 'antigravity', 'z'],
    hidden: ['a'],
  })
  expect(
    startAgents(available, { order: ['z', 'missing', 'codex', 'z'], hidden: ['claude', 'missing'] }, ['claude']),
  ).toMatchObject({ visible: ['z', 'codex', 'antigravity', 'a'], hidden: ['claude'] })
  expect(startAgents([], automatic, ['claude'])).toMatchObject({ visible: [], hidden: [] })
})

test('reopening the menu picks up changes saved by another screen', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={[connectedHost()]} notify={vi.fn()}>
        <App store={store} version="0" renderTab={() => null} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  act(() => {
    fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [], available: ['codex', 'claude'] })
    store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-tabs' })
  })
  await fake.client.settings.patch({ startAgentLayout: { order: [], hidden: ['codex', 'claude'] } })
  fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Worktree for new tabs' }), {
    target: { value: JSON.stringify(['h1', 'wt-tabs']) },
  })
  await screen.findByText('Show 2 hidden agents')
  expect(screen.queryByRole('menuitem', { name: /Codex/ })).toBeNull()
  expect(screen.queryByText('No agents on this device')).toBeNull()
})
