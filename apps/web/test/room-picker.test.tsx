import { DEFAULT_PERSONALITY, emptyChannels, type Member, type Team } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { useDmLocations } from '../src/chrome/use-room-view.js'
import { RoomView } from '../src/chrome/RoomView.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

const member = (id: string, name: string): Member => ({
  id,
  name,
  color: '#4B76D1',
  role: '검토',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 1,
})
const members = [member('a', '민수'), member('b', '서하')]
const room = { id: 'r', name: '개발', leadId: 'a', participants: members.map((m) => ({ memberId: m.id, ref: null })) }
const team = { id: 't', name: '백엔드', memberIds: ['b'], leadId: null } as unknown as Team
type Props = ComponentProps<typeof RoomView>

function Room({ act: submit }: { act?: (a: unknown) => void }) {
  const [draft, write] = useState('')
  const data = emptyChannels()
  data.rooms.push(room)
  if (submit) {
    data.messages.push({
      id: 'q',
      threadId: 'q',
      roomId: 'r',
      name: 'User',
      author: null,
      text: 'Update',
      at: 1,
      targets: ['a'],
    })
    data.runs.push({
      id: 'run',
      origin: 'q',
      messageId: 'q',
      memberId: 'a',
      state: 'waiting',
      ref: null,
      choices: [{ id: 'procedure', name: 'Implement', approval: true, work: true, updatedAt: 1 }],
    })
  }
  const rooms = { data, room, roomId: 'r', draft, write, act: submit } as unknown
  const props = {
    rooms: rooms as Props['rooms'],
    members,
    teams: [team],
    spaces: submit ? [{ hostId: 'h', worktreeId: 'tree', label: 'Project' }] : [],
    workflows: [],
    reader: {},
    skills: async () => [
      { name: 'my-test', description: '시험' },
      { name: 'deploy', description: '배포' },
    ],
  } as unknown as Props
  return (
    <I18nProvider lang="ko">
      <RoomView {...props} />
    </I18nProvider>
  )
}
const type = async (value: string) => {
  const field = screen.getByRole<HTMLTextAreaElement>('textbox')
  fireEvent.change(field, { target: { value, selectionStart: value.length, selectionEnd: value.length } })
  await act(() => new Promise((r) => setTimeout(r, 20)))
  return field
}

test('채널에서 /로 스킬을, @로 팀과 팀원을 찾아 넣는다', async () => {
  render(<Room />)
  const field = await type('/test')
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('/my-test')])
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(field.value).toBe('/my-test ')
  await type('@')
  expect(screen.getAllByRole('option').map((o) => o.querySelector('strong')!.textContent)).toEqual([
    '@백엔드',
    '@민수',
    '@서하',
    '@all',
  ])
  await type('@백')
  fireEvent.click(screen.getByRole('option'))
  expect(field.value).toBe('@백엔드 ')
  // 부른 팀의 팀원이 받는 사람으로 보인다.
  expect(document.querySelector('.room-compose > div:last-child small')?.textContent).toMatch(/^서하 ·/)
})

test('워크트리가 없으면 대화 탭만 표시한다', () => {
  render(<Room />)
  const bar = document.querySelector('.room-meta')!
  expect([...bar.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
    '대화',
    '팀 설정',
    '맡긴 작업',
  ])
})

test('DM은 화면에서 선택한 워크트리를 상속하지 않고 직접 고른 위치만 사용한다', async () => {
  const sent: unknown[] = []
  const space = { hostId: 'h', worktreeId: 'w', label: 'app / main' }
  const rooms = {
    data: emptyChannels(),
    roomId: 'dm:a',
    dmId: 'a',
    draft: 'hello',
    write: () => {},
    act: async (action: unknown) => {
      sent.push(action)
    },
  }
  const props = {
    rooms,
    members,
    teams: [],
    spaces: [space],
    selected: space,
    workflows: [],
    skills: async () => [],
  } as unknown as Props
  function Window({ overrides }: { overrides: Partial<Props> }) {
    const [store] = useState(() => createPitterStore(fakeClient().client))
    const dmLocations = useDmLocations(overrides.spaces ?? props.spaces)
    return (
      <I18nProvider lang="ko">
        <RoomView key={overrides.rooms?.roomId} {...props} {...overrides} store={store} dmLocations={dmLocations} />
      </I18nProvider>
    )
  }
  const view = (overrides: Partial<Props>) => <Window overrides={overrides} />
  const { rerender } = render(view({}))
  const send = async () => {
    await act(async () => {
      fireEvent.submit(document.querySelector('.room-compose')!)
    })
  }
  expect(screen.queryByRole('combobox')).toBeNull()
  await send()
  expect(sent[0]).toMatchObject({ roomId: 'dm:a', dmRef: undefined })
  fireEvent.click(screen.getByRole('button', { name: '위치 변경' }))
  fireEvent.click(screen.getByText(space.label))
  await send()
  expect(sent[1]).toMatchObject({ dmRef: { hostId: 'h', worktreeId: 'w' } })
  const other = { ...rooms, roomId: 'dm:b', dmId: 'b' } as unknown as Props['rooms']
  const remote = { ...space, hostId: 'remote', label: 'remote / main' }
  const both = [space, remote]
  rerender(view({ rooms: other, spaces: both }))
  await send()
  expect(sent.at(-1)).toMatchObject({ roomId: 'dm:b', dmRef: undefined })
  rerender(view({ spaces: both, members: [{ ...members[0]!, session: { ...remote, sessionId: 's' } }] }))
  await send()
  expect(sent.at(-1)).toMatchObject({ dmRef: undefined })
  const thread = { ...props.rooms, thread: 'root', data: emptyChannels() }
  thread.data.runs.push({ id: 'run', origin: 'root', messageId: 'root', memberId: 'a', state: 'done', ref: remote })
  rerender(view({ spaces: both, rooms: thread }))
  await send()
  expect(sent.at(-1)).toMatchObject({ threadId: 'root', dmRef: { hostId: 'remote', worktreeId: 'w' } })
  rerender(view({ spaces: both }))
  await send()
  expect(sent.at(-1)).toMatchObject({ dmRef: { hostId: 'h', worktreeId: 'w' } })
  rerender(view({ rooms: other, spaces: [remote] }))
  rerender(view({ spaces: both, teams: [{ ...team, memberIds: ['a'], defaultSpace: remote }] }))
  await send()
  expect(sent.at(-1)).toMatchObject({ dmRef: undefined })
  rerender(view({ spaces: [] }))
  await send()
  expect(sent.at(-1)).toMatchObject({ dmRef: undefined })
  rerender(view({ rooms: other }))
  await send()
  expect(sent.at(-1)).toMatchObject({ roomId: 'dm:b', dmRef: undefined })
  const home = { ...team, defaultSpace: space }
  rerender(view({ rooms: other, teams: [home] }))
  await send()
  expect(sent.at(-1)).toMatchObject({ dmRef: { hostId: 'h', worktreeId: 'w' } })
  const second = { ...space, worktreeId: 'other', label: 'app / other' }
  rerender(view({ rooms: other, spaces: [space, second], teams: [home, { ...team, id: 'u', defaultSpace: second }] }))
  await send()
  expect(sent.at(-1)).toMatchObject({ dmRef: undefined })
  rerender(view({ rooms: other, teams: [home] }))
  fireEvent.click(screen.getByRole('button', { name: /위치 변경/ }))
  fireEvent.click(screen.getByText('작업 위치 없음'))
  rerender(view({}))
  rerender(view({ rooms: other, teams: [home] }))
  await send()
  expect(sent.at(-1)).toMatchObject({ dmRef: undefined })
  rerender(<Window key="another-window" overrides={{ rooms: other, teams: [home] }} />)
  await send()
  expect(sent.at(-1)).toMatchObject({ dmRef: { hostId: 'h', worktreeId: 'w' } })
})

test('a procedure needs no explicit selection and can request a new tree', async () => {
  const submit = vi.fn()
  render(<Room act={submit} />)
  const button = screen.getByRole('button', { name: /Implement/ })
  fireEvent.click(button)
  expect(submit).toHaveBeenCalledWith({ kind: 'choose', runId: 'run', workflowId: 'procedure', workspace: undefined })
  const select = screen.getByRole('combobox')
  expect(select.querySelector('optgroup option')?.textContent).toBe('Project')
  fireEvent.change(select, { target: { value: 'new' } })
  fireEvent.click(button)
  expect(submit).toHaveBeenLastCalledWith({
    kind: 'choose',
    runId: 'run',
    workflowId: 'procedure',
    workspace: undefined,
    fresh: true,
  })
})

test('the first step offers a bot before asking for a channel lead', () => {
  const editMember = vi.fn()
  const edit = vi.fn()
  const props = {
    rooms: { data: emptyChannels(), edit, draft: '' },
    firstUse: { hasTicket: true, ticket: vi.fn(), phone: vi.fn() },
    editMember,
    members: [],
    teams: [],
    workflows: [],
    spaces: [],
    reader: {},
  } as unknown as Props
  const view = (people: Member[]) => (
    <I18nProvider lang="en">
      <RoomView {...props} members={people} />
    </I18nProvider>
  )
  const { rerender } = render(view([]))
  fireEvent.click(screen.getByRole('button', { name: 'Add bot' }))
  expect(editMember).toHaveBeenCalledWith('new')
  expect(screen.queryByRole('button', { name: 'Open folder' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'New ticket' })).toBeNull()
  rerender(view(members))
  fireEvent.click(screen.getByRole('button', { name: 'Create channel' }))
  expect(edit).toHaveBeenCalledWith({})
})

test('room messages keep the reply context separate from the draft and preview only trusted GitHub links', () => {
  const data = emptyChannels()
  const root = {
    id: 'post',
    threadId: 'post',
    roomId: 'r',
    name: 'User',
    author: null,
    text: 'Review this',
    at: 1,
    targets: ['a'],
  }
  data.messages.push(
    root,
    {
      ...root,
      id: 'answer',
      name: members[0]!.name,
      author: 'a',
      text: 'https://github.com/example/repo/pull/42',
      at: 2,
    },
    {
      ...root,
      id: 'other',
      name: members[0]!.name,
      author: 'a',
      text: 'https://github.com.example.com/example/repo/issues/43',
      at: 3,
    },
  )
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  const props = {
    rooms: { data, room, roomId: 'r', thread: 'post', draft: 'Keep this', write: vi.fn() },
    members,
    teams: [team],
    spaces: [],
    workflows: [],
    reader: {},
    store,
  } as unknown as Props
  render(
    <I18nProvider lang="ko">
      <RoomView {...props} />
    </I18nProvider>,
  )
  expect(document.querySelector('.room-compose blockquote')?.textContent).toContain('Review this')
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Keep this')
  expect(document.querySelectorAll('.room-reference')).toHaveLength(1)
  expect(document.querySelector('.room-reference a')?.getAttribute('href')).toBe(
    'https://github.com/example/repo/pull/42/files',
  )
  expect(document.querySelectorAll('.room-role')).toHaveLength(1)
  const trigger = screen.getByRole('button', { name: '링크 상세 보기' })
  fireEvent.click(trigger)
  const panel = screen.getByRole('complementary', { name: 'example/repo · PR #42' })
  expect(panel.textContent).toContain('Review this')
  expect(panel.textContent).toContain(members[0]!.name)
  const update = (repo: string, title: string, counts = {}) => {
    const pr = {
      number: 42,
      url: 'https://github.com/' + repo + '/repo/pull/42',
      state: 'open' as const,
      title,
      checks: 'success' as const,
      ...counts,
    }
    act(() => {
      fake.emit({
        v: 1,
        type: 'reviews.changed',
        reviews: [
          {
            hostId: 'h1',
            worktreeId: 'wt-main',
            target: 'a'.repeat(64),
            status: { ...fake.pr.status, lookup: 'found', pr },
            checks: [],
          },
        ],
      })
    })
  }
  update('another', 'Unrelated pull request')
  expect(screen.queryByText('Unrelated pull request')).toBeNull()
  update('example', 'Keep the draft', { additions: 42, deletions: 0 })
  expect(screen.getAllByText('Keep the draft')).toHaveLength(2)
  expect(screen.getAllByText('+42')).toHaveLength(2)
  expect(screen.getAllByText('−0')).toHaveLength(2)
  update('example', 'Updated title')
  expect(screen.queryByText('+42')).toBeNull()
  expect(screen.getAllByText('Updated title')).toHaveLength(2)
  expect(panel.contains(document.activeElement)).toBe(true)
  fireEvent.keyDown(panel, { key: 'Escape' })
  expect(document.activeElement).toBe(trigger)
  expect(panel.isConnected).toBe(false)
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Keep this')
})
