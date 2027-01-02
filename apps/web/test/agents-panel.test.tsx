import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { AgentsPanel } from '../src/chrome/AgentsPanel.js'
import { TabIcon } from '../src/chrome/TabRow.js'
import { I18nProvider } from '../src/i18n/index.js'
import { emptyChannels, DEFAULT_PERSONALITY, type Member, type Team } from '@pitter/protocol'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('팀이 없으면 세션이 있어도 팀을 만들라고 안내한다', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ title: 'Review PR', worktreeId: 'gone' })],
      available: ['claude'],
    })
  })
  // 세션은 스페이스 탭에 있고, 목록에 없는 워크트리의 세션도 열 수 있다.
  const toggle = screen.getByRole('button', { name: 'Shared worktrees' })
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle)
  expect(within(screen.getByRole('group', { name: 'Other sessions' })).getByText('Review PR')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Team' }))
  expect(screen.queryByText('Review PR')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Create a bot' }))
  expect(screen.getByRole('dialog', { name: 'New bot' })).toBeTruthy()
})

test('비서는 Bots 목록의 기본 Bot이고 누르면 하나뿐인 비서 대화를 연다', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  // 스페이스 탭에는 비서 카드를 따로 두지 않는다.
  expect(screen.queryByRole('button', { name: /Pitter assistant/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Team' }))
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'teams.changed',
      members: [],
      teams: [],
      assistant: { hostId: 'h1', sessionId: 'main', worktreeId: 'private' },
    })
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ sessionId: 'main', status: 'attention', lastMessage: 'Which space?' })],
      available: ['codex'],
    })
  })
  const row = screen.getByRole('button', { name: /^Pitter assistant/ })
  expect(within(row).getByRole('img', { name: 'Default' })).toBeTruthy()
  expect(within(row).getByText('Which space?')).toBeTruthy()
  // 비서는 설정할 수 있지만 지우거나 팀에 넣을 수 없다. 이름을 짓지 않으면 이름은 보내지 않는다.
  fireEvent.click(screen.getByRole('button', { name: 'More: Pitter assistant' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Bot settings' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'More' }))
  expect(
    within(dialog)
      .getAllByRole('menuitem')
      .map((x) => x.textContent),
  ).toEqual(['Start a new conversation'])
  fireEvent.click(within(dialog).getByRole('button', { name: 'More' }))
  expect(within(dialog).getByText(/당신은 Pitter의 개인 비서입니다/)).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('tab', { name: 'Run settings' }))
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reasoning effort' }), { target: { value: 'low' } })
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Save' })))
  const sent = JSON.parse(fake.teamCalls.at(-1)!.replace('patchAssistant:', ''))
  expect(sent).toMatchObject({ effort: 'low', engine: 'codex' })
  expect(sent).not.toHaveProperty('name')
  expect(sent).not.toHaveProperty('teamIds')
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'teams.changed',
      members: [],
      teams: [],
      assistant: { hostId: 'h1', sessionId: 'main', worktreeId: 'private' },
    })
  })
  fireEvent.click(screen.getByRole('button', { name: 'More: Pitter assistant' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Bot settings' }))
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Start a new conversation' }))
  expect(screen.getByRole('dialog', { name: 'Leave this one and start fresh?' })).toBeTruthy()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start without saving' })))
  expect(fake.teamCalls.at(-1)).toBe('renewAssistant')
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'teams.changed',
      members: [],
      teams: [],
      assistant: { hostId: 'h1', sessionId: 'main', worktreeId: 'private' },
    })
  })
  expect(screen.getByRole('button', { name: 'Create a team' })).toBeTruthy()
  fireEvent.click(row)
  fireEvent.click(row)
  expect(store.get().tabs.filter((x) => x.kind === 'agent')).toMatchObject([{ assistant: true, sessionId: 'main' }])
  expect(row.getAttribute('aria-pressed')).toBe('true')
})

test('needs-you count in header', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.queryByRole('button', { name: /Needs you \d/ })).toBeNull()
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention' }), summary({ sessionId: 's2', status: 'working' })],
      available: ['claude'],
    })
  })
  expect(screen.getByRole('button', { name: 'Needs you 1' })).toBeTruthy()
  // 제목 옆의 수는 세션이 아니라 Bot 수다. 기본 Bot은 늘 있다.
  fireEvent.click(screen.getByRole('button', { name: 'Team' }))
  expect(screen.getByRole('heading', { name: /^Team 1/ })).toBeTruthy()
})

const mem = (id: string, name: string, over: Partial<Member> = {}): Member => ({
  id,
  name,
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
  ...over,
})
const team = (over: Partial<Team> = {}): Team => ({
  id: 't1',
  name: 'Release',
  color: 'purple',
  owns: '',
  memberIds: ['m1', 'm2', 'm3'],
  leadId: 'm1',
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
  ...over,
})

test('teams list members with status from their sessions, other sessions stay out', () => {
  const opened: string[] = []
  const edited: string[] = []
  const flows: string[] = []
  render(
    <I18nProvider lang="en">
      <AgentsPanel
        agents={{
          h1: [
            summary({ sessionId: 's1', status: 'attention', lastMessage: 'Allow pnpm test?' }),
            summary({ sessionId: 's2', status: 'working', title: 'Loose session' }),
            summary({ sessionId: 's3', status: 'unknown' }),
          ],
        }}
        teams={[team()]}
        members={[
          mem('m1', '서하', { session: { hostId: 'h1', worktreeId: 'w', sessionId: 's1' } }),
          mem('m2', '태오', { engine: 'codex', session: { hostId: 'h1', worktreeId: 'w', sessionId: 'gone' } }),
          mem('m3', '하린', { session: { hostId: 'h1', worktreeId: 'w', sessionId: 's3' } }),
        ]}
        onMember={(id) => opened.push(id)}
        onEditMember={(id) => edited.push(id)}
        onNewTeam={() => undefined}
        onNewMember={() => undefined}
        onTeamWorkflow={(id) => flows.push(`team:${id}`)}
        onMemberWorkflow={(id) => flows.push(`member:${id}`)}
      />
    </I18nProvider>,
  )
  const release = screen.getByRole('group', { name: 'Release' })
  const menu = (name: string, item: string) => {
    fireEvent.click(within(release).getByRole('button', { name: 'More: ' + name }))
    fireEvent.click(screen.getByRole('menuitem', { name: item }))
  }
  menu('Release', 'Team workflow')
  menu('서하', 'Bot workflow')
  expect(flows).toEqual([`team:${team().id}`, 'member:m1'])
  expect(within(release).getByText('3')).toBeTruthy()
  const seoha = within(release).getByRole('button', { name: /^서하/ })
  expect(within(seoha).getByText('서하')).toBeTruthy()
  expect(seoha.textContent).toContain('서하 - Release manager')
  expect(seoha.textContent).toContain('Needs you')
  expect(within(seoha).getByText('Allow pnpm test?').style.color).toBe('var(--bot-warning, var(--redtext))')
  expect(within(seoha).getByText('서').getAttribute('style')).toContain('rgb(208, 105, 74)')
  // A bot with nothing going on has no badge.
  expect(within(release).queryByText(/Idle|Checking status/)).toBeNull()
  expect(within(release).getByText('★')).toBeTruthy()
  // Bot 목록에는 모델을 보이지 않는다.
  expect(release.querySelector('[data-engine]')).toBeNull()
  fireEvent.click(seoha)
  menu('태오', 'Bot settings')
  expect(opened).toEqual(['m1'])
  expect(edited).toEqual(['m2'])
  // 팀원에 묶이지 않은 세션은 여기 없다(스페이스 탭).
  expect(screen.queryByText('Loose session')).toBeNull()
  fireEvent.click(within(release).getByRole('button', { name: /Release/, expanded: true }))
  expect(within(release).queryByRole('button', { name: /^서하/ })).toBeNull()
})

test('the bell lists pending sessions before opening the selected session', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ sessionId: 's9', status: 'attention', title: 'Review PR' })],
      available: ['claude'],
    })
  })
  fireEvent.click(screen.getByRole('button', { name: 'Needs you 1' }))
  expect(store.get().tabs).toHaveLength(0)
  const panel = screen.getByRole('dialog', { name: 'Notifications' })
  fireEvent.click(within(panel).getByRole('button', { name: /Review PR/ }))
  expect(panel.isConnected).toBe(false)
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', sessionId: 's9' })
})

test('members on no team still show under No team', () => {
  const edited: string[] = []
  render(
    <I18nProvider lang="en">
      <AgentsPanel
        agents={{}}
        teams={[]}
        members={[mem('m9', '보라')]}
        onMember={() => {}}
        onEditMember={(id) => edited.push(id)}
        onNewTeam={() => undefined}
        onNewMember={() => undefined}
      />
    </I18nProvider>,
  )
  const loose = screen.getByRole('group', { name: 'No team' })
  fireEvent.click(within(loose).getByRole('button', { name: 'More: 보라' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Bot settings' }))
  expect(edited).toEqual(['m9'])
})

test('브라우저 공간을 쓰는 팀원 줄에서 공간을 연다', () => {
  const opened: string[] = []
  const m = {
    id: 'm1',
    name: '서하',
    color: '#D0694A',
    role: '',
    engine: 'claude',
    personality: DEFAULT_PERSONALITY,
    instructions: '',
    createdAt: 1,
    session: { hostId: 'h1', worktreeId: 'w', sessionId: 's2' },
  } satisfies Member
  const space = (id: string, sessionId: string, state: 'agent' | 'waiting' = 'agent') => ({
    id,
    name: id,
    state,
    running: false,
    pages: [],
    session: { hostId: 'h1', sessionId },
  })
  render(
    <I18nProvider lang="ko">
      <AgentsPanel
        agents={{ h1: [summary({ title: '조사' }), summary({ sessionId: 's2' }), summary({ sessionId: 's3' })] }}
        teams={[]}
        members={[m]}
        spaces={[space('a', 's1'), space('b', 's2'), space('c', 's2', 'waiting')]}
        onSpace={(id) => opened.push(id)}
        onMember={() => opened.push('팀원')}
        onEditMember={() => undefined}
        onNewTeam={() => undefined}
        onNewMember={() => undefined}
      />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: '브라우저 공간 열기' }))
  // 답이 필요한 공간을 먼저 연다.
  expect(opened).toEqual(['c'])
})

test('Bot 대화 탭은 모델 대신 Bot의 아바타를 보인다', () => {
  const tab = (over: object) =>
    ({ id: 't', kind: 'agent', hostId: 'h1', agent: 'claude', title: '서하', ...over }) as const
  const bots = [mem('m1', '서하')]
  const { container, rerender } = render(<TabIcon tab={tab({ memberId: 'm1' })} size={15} members={bots} />)
  expect(container.textContent).toBe('서')
  expect(container.querySelector('[data-engine]')).toBeNull()
  // Bot에 묶이지 않은 세션은 어떤 도구인지 보여야 한다.
  rerender(<TabIcon tab={tab({})} size={15} members={bots} />)
  expect(container.querySelector('[data-engine="claude"]')).toBeTruthy()
})

async function openShortcuts(search?: (text: string) => Promise<string[]>) {
  const fake = fakeClient()
  fake.teams.members = [mem('m1', 'Ada')]
  fake.teams.teams = [team({ memberIds: ['m1'] })]
  if (search) fake.client.channels.search = search
  fake.client.channels.list = async () => ({
    ...emptyChannels(),
    ...(search ? { older: [{ roomId: 'r', before: '500' }] } : {}),
    rooms: [{ id: 'r', name: 'Planning', leadId: 'm1', participants: [{ memberId: 'm1', ref: null }] }],
  })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  return fake
}

test('channel search includes older messages and drops matches when the query changes', async () => {
  const lookup = vi.fn(async (q: string) => (q === 'old plan' ? ['r'] : []))
  await openShortcuts(lookup)
  const list = within(document.querySelector<HTMLElement>('.ch-list')!)
  expect(list.getByText('Planning')).toBeDefined()
  const search = screen.getByLabelText('Search channels, sessions and people')
  fireEvent.change(search, { target: { value: 'Old plan' } })
  expect(list.queryByText('Planning')).toBeNull()
  await list.findByText('Planning')
  expect(lookup).toHaveBeenCalledWith('old plan')
  fireEvent.change(search, { target: { value: 'not found' } })
  expect(list.queryByText('Planning')).toBeNull()
})

test('channel search refreshes older matches after history changes on reconnect', async () => {
  const lookup = vi.fn(async (): Promise<string[]> => []).mockResolvedValueOnce(['r'])
  const fake = await openShortcuts(lookup)
  const list = within(document.querySelector<HTMLElement>('.ch-list')!)
  fireEvent.change(screen.getByLabelText('Search channels, sessions and people'), { target: { value: 'old plan' } })
  await list.findByText('Planning')
  const snapshot = await fake.client.channels.list(-1)
  fake.client.channels.list = async () => ({ ...snapshot!, revision: snapshot!.revision + 1 })
  await act(async () => fake.reconnect())
  await waitFor(() => expect(list.queryByText('Planning')).toBeNull())
  expect(lookup).toHaveBeenCalledTimes(2)
})

const items = () => screen.getAllByRole('menuitem').map((b) => b.textContent)
const tabs = ['Open in new tab', 'Open in split right', 'Open in split below']
function more(row: HTMLElement, name: string) {
  return within(row.closest<HTMLElement>('[data-row-menu]')!).getByRole('button', { name: 'More: ' + name })
}

test('channel shortcuts share pointer and keyboard menus, restore focus and open settings', async () => {
  await openShortcuts()
  const channel = screen.getByText('Planning', { selector: '.ch-row span' }).closest('button')!
  const expected = [...tabs, 'Channel settings', 'Manage members']
  fireEvent.contextMenu(channel)
  expect(items()).toEqual(expected)
  fireEvent.keyDown(window, { key: 'Escape' })
  channel.focus()
  fireEvent.keyDown(channel, { key: 'F10', shiftKey: true })
  expect(items()).toEqual(expected)
  expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[0])
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(document.activeElement).toBe(channel)
  fireEvent.click(more(channel, 'Planning'))
  expect(items()).toEqual(expected)
  for (const name of ['Channel settings', 'Manage members']) {
    fireEvent.click(screen.getByRole('menuitem', { name }))
    const panel = screen.getByRole('region', { name: 'Channel settings' })
    expect(within(panel).getByLabelText('Channel name')).toHaveProperty('value', 'Planning')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(panel.isConnected).toBe(false)
    if (name === 'Channel settings') fireEvent.contextMenu(channel)
  }
})

test('DM, bot and team shortcuts cancel bot deletion and confirm team deletion', async () => {
  const fake = await openShortcuts()
  const dm = screen.getByText(/^Ada\b/, { selector: '.ch-row span' })
  fireEvent.click(more(dm, 'Ada'))
  expect(items()).toEqual([...tabs, 'Bot settings', 'Start a conversation', 'Delete bot'])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete bot' }))
  const bot = screen.getByRole('dialog', { name: 'Ada · Bot settings' })
  expect(within(bot).getByText('Delete Ada?')).toBeTruthy()
  expect(within(bot).queryByRole('button', { name: 'Save' })).toBeNull()
  expect(fake.teamCalls).toEqual([])
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(bot.isConnected).toBe(false)
  expect(fake.teamCalls).toEqual([])
  const rail = within(screen.getByRole('navigation', { name: 'App rail' }))
  fireEvent.click(rail.getByRole('button', { name: 'Team' }))
  fireEvent.contextMenu(screen.getByText('Ada', { selector: '[data-member] span' }))
  expect(items()).toEqual(['Bot settings', 'Manage teams', 'Start a conversation', 'Bot workflow', 'Delete bot'])
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.keyDown(screen.getByRole('button', { expanded: true, name: /Release/ }), { key: 'ContextMenu' })
  expect(items()).toEqual(['Team settings', 'Manage members', 'Team workflow', 'Delete team'])
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete team' }))
  expect(fake.teamCalls).toEqual([])
  const settings = within(screen.getByRole('dialog', { name: 'Release · Team settings' }))
  expect(settings.getByText('Delete Release?')).toBeTruthy()
  fireEvent.click(settings.getByRole('button', { name: 'Delete' }))
  await flush()
  expect(fake.teamCalls).toEqual(['deleteTeam:t1'])
})
