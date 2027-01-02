import { pick } from './fields.js'
import { DEFAULT_PERSONALITY, type Member, type Team } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { Notices } from '../src/chrome/Notices.js'
import { TeamsScreen } from '../src/mobile/TeamsScreen.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { connectedHost, fakeClient, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const member = (over: Partial<Member> = {}): Member => ({
  id: 'm1',
  name: '서하',
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  session: { hostId: 'h1', worktreeId: 'wt-main', sessionId: 's1' },
  createdAt: 1,
  ...over,
})
const team = (over: Partial<Team> = {}): Team => ({
  id: 't1',
  name: 'Release',
  color: 'purple',
  owns: '',
  memberIds: ['m1', 'm2'],
  leadId: 'm1',
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
  ...over,
})

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()] })
  fake.teams.teams = [team()]
  fake.teams.members = [
    member({ model: 'opus' }),
    member({ id: 'm2', name: '도윤', engine: 'codex', session: undefined }),
  ]
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  act(() =>
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention', title: 'Release', lastMessage: 'Release notes' })],
      available: ['claude', 'codex'],
    }),
  )
  const onOpen = vi.fn()
  const onSettings = vi.fn()
  render(
    <I18nProvider lang="en">
      <TeamsScreen store={store} onOpen={onOpen} onSettings={onSettings} onTab={() => {}} />
    </I18nProvider>,
  )
  return { fake, store, onOpen, onSettings }
}

test('teams screen lists teams and members, row opens the session', async () => {
  const { store, onOpen, onSettings } = await setup()
  expect(screen.getByRole('heading', { name: 'Bots' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Bots' }).getAttribute('aria-current')).toBe('page')
  const group = screen.getByRole('group', { name: 'Release' })
  expect(within(group).getByText('2')).toBeTruthy()
  const row = group.querySelector('[data-member="m1"]') as HTMLElement
  expect(within(row).getByText('Needs you')).toBeTruthy()
  expect(within(row).getByText('Release notes')).toBeTruthy()
  expect(within(row).queryByText('More')).toBeNull()
  fireEvent.click(within(row).getAllByRole('button')[0]!)
  expect(store.get().tabs[0]).toMatchObject({ kind: 'agent', sessionId: 's1', title: '서하' })
  expect(onOpen).toHaveBeenCalled()
  expect(screen.queryByText(/limit \d+%/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(onSettings).toHaveBeenCalled()
})

test('the bot menu opens its settings and saves the changes', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByRole('button', { name: 'More: 서하' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Bot settings' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('Role'), { target: { value: '영상 제작' } })
  fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: '서하2' } })
  fireEvent.click(within(dialog).getByRole('button', { name: /Claude Code/ }))
  fireEvent.click(screen.getByRole('option', { name: /Antigravity/ }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
  await flush()
  const call = fake.teamCalls.find((x) => x.startsWith('patchMember:m1:'))!
  expect(JSON.parse(call.slice('patchMember:m1:'.length))).toMatchObject({
    name: '서하2',
    role: '영상 제작',
    engine: 'antigravity',
    model: null,
  })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('new team sheet creates a team with members and a workflow', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByRole('button', { name: '+ New team' }))
  const sheet = screen.getByRole('dialog', { name: 'New team' })
  const create = within(sheet).getByRole('button', { name: 'Create team' }) as HTMLButtonElement
  expect(create.disabled).toBe(true)
  fireEvent.change(within(sheet).getByLabelText('Team name'), { target: { value: 'QA' } })
  fireEvent.click(within(sheet).getByRole('button', { name: 'Choose bots' }))
  fireEvent.click(within(sheet).getByRole('button', { name: /^도윤/ }))
  pick('Workflow template', /Release pipeline/)
  fireEvent.click(create)
  await flush()
  const call = fake.teamCalls.at(-1)!
  expect(call.startsWith('createTeam:')).toBe(true)
  expect(JSON.parse(call.slice('createTeam:'.length))).toMatchObject({
    name: 'QA',
    memberIds: ['m2'],
    workflow: 'release',
  })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('phone notices sit above the bottom tabs', () => {
  render(
    <I18nProvider lang="en">
      <Notices notices={[{ id: 'n1', message: 'Weekly limit 100%' }]} onDismiss={() => {}} bottom={96} />
    </I18nProvider>,
  )
  const box = screen.getByRole('alert').parentElement!
  expect(box.style.bottom).toBe('96px')
})

test('holding a bot opens one menu without opening its chat, and team deletion requires confirmation', async () => {
  const { fake, onOpen } = await setup()
  const row = screen.getByText('Release notes').closest('button')!
  vi.useFakeTimers()
  try {
    fireEvent.pointerDown(row, { pointerType: 'touch', clientX: 8, clientY: 9 })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(screen.getByRole('menuitem', { name: 'Manage teams' })).toBeTruthy()
    fireEvent.contextMenu(row)
    fireEvent.click(row)
    fireEvent.touchEnd(row)
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(onOpen).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete bot' }))
    expect(screen.getByText('Delete 서하?')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'More: Release' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete team' }))
    expect(screen.getByText('Delete Release?')).toBeTruthy()
    expect(fake.teamCalls).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

test('a limit that is almost used up opens in place with the time it resets', async () => {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const window = (kind: 'session' | 'weekly', usedPercent: number) => ({
    kind,
    usedPercent,
    resetText: kind === 'session' ? '5pm' : 'Monday',
  })
  fake.usage.h1 = {
    hostId: 'h1',
    engines: [
      { engine: 'claude', status: 'ok', windows: [window('session', 95), window('weekly', 41)], updatedAt: 1 },
      { engine: 'codex', status: 'ok', windows: [window('weekly', 20)], updatedAt: 1 },
    ],
  }
  const store = createPitterStore(fake.client)
  store.start()
  const onSettings = vi.fn()
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={[connectedHost()]} notify={() => {}}>
        <TeamsScreen store={store} onOpen={() => {}} onSettings={onSettings} onTab={() => {}} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  const warning = screen.getByRole('button', { name: 'Claude Code limit 95%' })
  const details = document.getElementById(warning.getAttribute('aria-controls')!)!
  expect(details.hidden).toBe(true)
  fireEvent.click(warning)
  expect(details.hidden).toBe(false)
  expect(within(details).getByText(/5pm/)).toBeTruthy()
  expect(within(details).getByText('41%')).toBeTruthy()
  expect(within(details).queryByText('20%')).toBeNull()
  fireEvent.click(warning)
  expect(details.hidden).toBe(true)
  expect(onSettings).not.toHaveBeenCalled()
})
