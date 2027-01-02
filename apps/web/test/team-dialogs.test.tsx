import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_PERSONALITY, emptyChannels, type Member, type Team } from '@pitter/protocol'
import { createMockBotTools } from '../src/api/mock-bot-tools.js'
import type { ProfileSource } from '../src/team/BotProfile.js'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { autoWrite } from '../src/team/autowrite.js'
import { MemberDialog } from '../src/team/MemberDialog.js'
import { TeamDialog } from '../src/team/TeamDialog.js'
// The dialog loads this on demand. Loading it here keeps that time out of the test.
import '../src/team/TeamWorkflow.js'
import { pick } from './fields.js'

const team = (id: string, name: string, over: Partial<Team> = {}): Team => ({
  id,
  name,
  color: 'purple',
  owns: '',
  memberIds: [],
  leadId: null,
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'review',
  createdAt: 1,
  ...over,
})
const seoha: Member = {
  id: 'm1',
  name: '서하',
  color: '#D0694A',
  role: 'Release manager',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: 'You are 서하.',
  createdAt: 1,
}

test('autoWrite follows the mockup template and role duty', () => {
  expect(autoWrite({ name: '서하', role: 'Release manager', team: 'Release' })).toBe(
    [
      'You are 서하, the Release manager on Release.',
      '- Write release notes in docs/release and keep tags and changelogs aligned with main.',
      '- When done, write the result and what is left on the ticket.',
    ].join('\n'),
  )
  expect(autoWrite({ name: 'X', role: 'Designer', team: '' })).toContain(
    '- Stay within the ticket scope and record results on the ticket when done.',
  )
})

function member(props: Partial<Parameters<typeof MemberDialog>[0]> = {}) {
  const onSave = vi.fn(async () => undefined)
  const onDelete = vi.fn(async () => undefined)
  const onClose = vi.fn()
  render(
    <I18nProvider lang="en">
      <MemberDialog
        teams={[team('t1', 'Release'), team('t2', 'Docs')]}
        memberTeams={[]}
        onSave={onSave}
        onDelete={onDelete}
        onClose={onClose}
        onConnectEngine={() => undefined}
        {...props}
      />
    </I18nProvider>,
  )
  return { onSave, onDelete, onClose }
}

test('new member: save is disabled until named, then sends all fields', async () => {
  const { onSave } = member()
  expect(screen.getByRole('dialog', { name: 'New bot' })).toBeTruthy()
  // Avoid recomputing accessible names for every button after each form update.
  const button = (text: string) => screen.getByText<HTMLButtonElement>(text, { selector: 'button' })
  const save = button('Save')
  expect(save.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: '하린' } })
  expect(save.disabled).toBe(false)
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'QA' } })
  fireEvent.click(button('Release'))
  fireEvent.click(button('Casual'))
  fireEvent.click(button('Small commits'))
  fireEvent.click(screen.getByText('Claude Code', { selector: 'button span' }).closest('button')!)
  fireEvent.click(screen.getByRole('option', { name: /Antigravity/ }))
  fireEvent.click(button('Auto-write'))
  expect((screen.getByLabelText('Instructions') as HTMLTextAreaElement).value).toContain(
    'You are 하린, the QA on Release.',
  )
  expect(button('Rewrite')).toBeTruthy()
  fireEvent.click(save)
  await Promise.resolve()
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      name: '하린',
      role: 'QA',
      engine: 'antigravity',
      teamIds: ['t1'],
      personality: expect.objectContaining({ tone: 'casual', traits: ['Thorough', 'Test first', 'Small commits'] }),
    }),
  )
})

test('existing member: title, delete needs a second click, edit workflow opens it', async () => {
  const onWorkflow = vi.fn()
  const { onDelete, onClose } = member({ member: seoha, memberTeams: ['t1'], onWorkflow })
  expect(screen.getByRole('dialog', { name: '서하 · Bot settings' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Release' }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Edit workflow' }))
  expect(onWorkflow).toHaveBeenCalled()
  expect(onClose).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Delete bot' }))
  expect(onDelete).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Delete 서하?' }))
  expect(onDelete).toHaveBeenCalled()
})

test('new team: name, colour, members with a lead, space and workflow', async () => {
  const onSave = vi.fn(async () => undefined)
  const onCreateAndEdit = vi.fn(async () => undefined)
  render(
    <I18nProvider lang="en">
      <TeamDialog
        members={[seoha, { ...seoha, id: 'm2', name: '도윤' }]}
        spaces={[{ hostId: 'h', worktreeId: 'w', label: 'krill · main' }]}
        onSave={onSave}
        onCreateAndEdit={onCreateAndEdit}
        onClose={() => undefined}
      />
    </I18nProvider>,
  )
  fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'QA' } })
  fireEvent.click(screen.getByRole('button', { name: 'Team colour blue' }))
  fireEvent.change(screen.getByLabelText('What the team owns'), { target: { value: 'Hands-on checks' } })
  fireEvent.click(screen.getByRole('button', { name: '서하 - Release manager' }))
  fireEvent.click(screen.getByRole('button', { name: '도윤 - Release manager' }))
  fireEvent.click(screen.getByRole('button', { name: 'Make 도윤 team lead' }))
  fireEvent.click(screen.getByRole('button', { name: 'More settings' }))
  const start = screen.getByRole('checkbox', { name: /start automatically/ })
  expect((start as HTMLInputElement).checked).toBe(false)
  fireEvent.click(start)
  pick('Default work location', 'krill · main')
  fireEvent.click(screen.getByRole('button', { name: /Release pipeline/ }))
  expect((screen.getByRole('button', { name: 'Create and edit workflow' }) as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Create team' }))
  await Promise.resolve()
  expect(onSave).toHaveBeenCalledWith({
    name: 'QA',
    color: 'blue',
    owns: 'Hands-on checks',
    memberIds: ['m1', 'm2'],
    leadId: 'm2',
    defaultSpace: { hostId: 'h', worktreeId: 'w' },
    pickUp: 'label',
    autoStartTickets: true,
    workflow: 'release',
  })
})

test('특성을 쓰다 Esc를 누르면 입력만 취소하고 창은 남는다', () => {
  const { onClose } = member({ member: seoha })
  fireEvent.click(screen.getByRole('button', { name: '+ Add custom' }))
  fireEvent.keyDown(screen.getByRole('textbox', { name: '+ Add custom' }), { key: 'Escape' })
  expect(screen.getByRole('button', { name: '+ Add custom' })).toBeTruthy()
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('있는 팀의 틀을 바꾸면 워크플로우가 바뀐다고 먼저 알린다', () => {
  render(
    <I18nProvider lang="en">
      <TeamDialog
        team={team('t1', 'Release')}
        members={[]}
        spaces={[]}
        onSave={async () => undefined}
        onClose={() => undefined}
      />
    </I18nProvider>,
  )
  expect(screen.queryByRole('note')).toBeNull()
  const other = team('t1', 'Release').workflow === 'blank' ? /Review loop/ : /Blank workflow/
  fireEvent.click(screen.getByRole('button', { name: other }))
  expect(screen.getByRole('note').textContent).toContain('turns it off')
})

test('새 팀은 이름만 있으면 만든다. 까닭을 이름 칸에서 알리고, Bot이 없으면 만드는 길을 보인다', async () => {
  const onSave = vi.fn(async () => undefined)
  const onNewMember = vi.fn()
  render(
    <I18nProvider lang="en">
      <TeamDialog members={[]} spaces={[]} onSave={onSave} onNewMember={onNewMember} onClose={() => undefined} />
    </I18nProvider>,
  )
  const name = screen.getByLabelText<HTMLInputElement>('Team name')
  await vi.waitFor(() => expect(document.activeElement).toBe(name))
  const why = document.getElementById(name.getAttribute('aria-describedby')!)!
  expect(why.textContent).toMatch(/A name is all you need/)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create team' }).disabled).toBe(true)
  // 고르지 않아도 되는 것은 접혀 있다.
  expect(screen.queryByLabelText('Default work location')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Create a bot' }))
  expect(onNewMember).toHaveBeenCalled()
  fireEvent.change(name, { target: { value: 'QA' } })
  expect(screen.queryByText(/A name is all you need/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Create team' }))
  await Promise.resolve()
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'QA', pickUp: 'label', workflow: 'review' }))
})

function source(over: Partial<ProfileSource['rooms']> = {}) {
  const data = {
    ...emptyChannels(),
    profiles: [{ memberId: 'm1', skills: ['hangul'], effort: 'high', limit: 2, access: 'auto' as const }],
  }
  const act = vi.fn(async () => data)
  const openRoom = vi.fn()
  const profile: ProfileSource = {
    rooms: { data, loaded: true, act, ...over } as unknown as ProfileSource['rooms'],
    skills: async () => [{ name: 'hangul', description: '' }],
    tools: createMockBotTools('m1'),
    members: [seoha],
    spaces: [],
    openRoom,
    openSession: () => undefined,
  }
  return { profile, act, openRoom }
}

test('switching to Antigravity clears the model and effort and asks before taking actions', async () => {
  const { profile, act } = source()
  const { onSave, onClose } = member({ member: { ...seoha, model: 'opus' }, profile })
  fireEvent.click(screen.getByRole('tab', { name: 'Run settings' }))
  fireEvent.click(screen.getByText('Claude Code', { selector: 'button span' }).closest('button')!)
  fireEvent.click(screen.getByRole('option', { name: /Antigravity/ }))
  expect(screen.queryByLabelText('Effort')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ engine: 'antigravity', model: null }))
  expect(act).toHaveBeenCalledWith(expect.objectContaining({ access: 'ask', effort: '', skills: ['hangul'] }))
})

test('changing only channel settings does not send the bot and keeps untouched values', async () => {
  const { profile, act } = source()
  const { onSave, onClose } = member({ member: seoha, profile })
  fireEvent.click(screen.getByRole('tab', { name: 'Run settings' }))
  const limit = screen.getByRole<HTMLInputElement>('textbox', { name: 'Concurrent sessions' })
  fireEvent.input(limit, { target: { value: '' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
  fireEvent.input(limit, { target: { value: '4' } })
  // Edits survive switching tabs.
  fireEvent.click(screen.getByRole('tab', { name: 'About' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(onSave).not.toHaveBeenCalled()
  expect(act).toHaveBeenCalledWith({
    kind: 'profile',
    memberId: 'm1',
    skills: ['hangul'],
    effort: 'high',
    limit: 4,
    access: 'auto',
  })
})

test('changing only the bot does not send channel settings', async () => {
  const { profile, act } = source()
  const { onSave, onClose } = member({ member: seoha, profile })
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'QA' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ role: 'QA' }))
  expect(act).not.toHaveBeenCalled()
})

test('a failed channel settings save keeps the dialog open and shows why', async () => {
  const { profile } = source({ act: vi.fn(async () => Promise.reject(new Error('offline'))) })
  const { onClose } = member({ member: seoha, profile })
  fireEvent.click(screen.getByRole('tab', { name: 'Run settings' }))
  fireEvent.input(screen.getByRole('textbox', { name: 'Concurrent sessions' }), { target: { value: '5' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect((await screen.findByRole('alert')).textContent).toBe('offline')
  expect(onClose).not.toHaveBeenCalled()
})

test('channel settings are locked until loaded, and arrow keys move between tabs', () => {
  const { profile, openRoom } = source({ loaded: false })
  member({ member: seoha, profile })
  fireEvent.keyDown(screen.getByRole('tab', { name: 'About' }), { key: 'ArrowLeft' })
  expect(screen.getByRole('tab', { name: /Sessions/ }).getAttribute('aria-selected')).toBe('true')
  fireEvent.click(screen.getByRole('tab', { name: 'Run settings' }))
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Concurrent sessions' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Message' }))
  expect(openRoom).toHaveBeenCalledWith('dm:m1')
})

test('a session in the bot folder shows that name instead of an internal id', () => {
  const at = { memberId: 'm1', roomId: 'dm:m1', agent: 'claude' as const, hostId: 'h' }
  const data = {
    ...emptyChannels(),
    sessions: [
      { ...at, home: true, worktreeId: 'folder:abc', sessionId: 's1', threadId: 't1' },
      { ...at, worktreeId: 'w', sessionId: 's2', threadId: 't2' },
    ],
  }
  const { profile } = source({ data })
  member({ member: seoha, profile: { ...profile, spaces: [{ hostId: 'h', worktreeId: 'w', label: 'pitter · main' }] } })
  fireEvent.click(screen.getByRole('tab', { name: /Sessions/ }))
  expect(screen.getByText(/· Bot folder$/)).toBeTruthy()
  expect(screen.getByText(/· pitter · main$/)).toBeTruthy()
  expect(screen.queryByText(/folder:abc/)).toBeNull()
})

test('channel team views keep team edits separate from workflow saves, test runs and canvas navigation', async () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  const docs = team('t', 'Docs')
  const onSave = vi.fn(async () => {})
  const onClose = vi.fn()
  render(
    <I18nProvider lang="en">
      <TeamDialog
        team={docs}
        members={[seoha]}
        spaces={[]}
        onSave={onSave}
        onClose={onClose}
        channel={{
          store,
          choices: [docs],
          teams: [docs],
          select: vi.fn(),
        }}
      />
    </I18nProvider>,
  )
  const tab = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
  fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Editorial' } })
  // React holds back late content for 300 ms after a fallback. Inside act it shows as soon as it is loaded.
  await act(async () => {
    tab(/^Workflow$/)
    await vi.dynamicImportSettled()
  })
  fireEvent.change(await screen.findByLabelText('Workflow name'), { target: { value: 'Review copy' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(store.get().workflows[0]?.name).toBe('Review copy'))
  expect(onSave).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Test run' }))
  await waitFor(() => expect(fake.workflowCalls).toContain('run:wf-1'))
  tab(/^Team$/)
  expect(screen.getByLabelText('Team name')).toHaveProperty('value', 'Editorial')
  tab(/^Workflow$/)
  fireEvent.click(screen.getByRole('button', { name: 'Edit on canvas' }))
  await waitFor(() => expect(store.get().editor?.workflowId).toBe('wf-1'))
  expect(onClose).toHaveBeenCalledOnce()
})

test('team settings in a chat stay open after saving and keep changes made elsewhere', async () => {
  const store = createPitterStore(fakeClient().client)
  const onSave = vi.fn<(d: unknown) => Promise<void>>(async () => {})
  const onClose = vi.fn()
  const view = (docs: Team) => (
    <I18nProvider lang="en">
      <TeamDialog
        team={docs}
        members={[seoha]}
        spaces={[]}
        onSave={onSave}
        onClose={onClose}
        channel={{ store, choices: [docs], teams: [docs], select: vi.fn() }}
      />
    </I18nProvider>
  )
  const docs = team('t', 'Docs')
  const { rerender } = render(view(docs))
  const name = () => screen.getByLabelText<HTMLInputElement>('Team name')
  const button = (label: string) => screen.getByRole<HTMLButtonElement>('button', { name: label })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(button('Save').disabled).toBe(true)
  fireEvent.change(name(), { target: { value: 'Draft' } })
  fireEvent.click(button('Cancel'))
  expect(name().value).toBe('Docs')
  fireEvent.change(name(), { target: { value: 'Editorial' } })
  rerender(view({ ...docs, owns: 'Guides' }))
  fireEvent.click(button('Save'))
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Editorial', owns: 'Guides' }))
  rerender(view({ ...docs, name: 'Editorial', owns: 'Guides' }))
  await waitFor(() => expect(button('Cancel').disabled).toBe(true))
  expect(name().value).toBe('Editorial')
  expect(onClose).not.toHaveBeenCalled()
})
