import { DEFAULT_PERSONALITY, emptyChannels, type ChannelAction, type ChannelRef } from '@pitter/protocol'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { RoomView } from '../src/chrome/RoomView.js'
import { prependPage, keepPages } from '../src/chrome/room-history.js'
import { roomAt } from '../src/chrome/rooms.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

const teamSpace = { hostId: 'local', worktreeId: 'main' }
const other = { hostId: 'remote', worktreeId: 'main' }
const spaces = [
  { ...teamSpace, label: 'Project / main' },
  { ...other, label: 'Other / main' },
]
function fixture(ref: ChannelRef | null = null, context?: 'prior' | 'ambiguous' | 'paged') {
  const data = emptyChannels()
  const earlier = vi.fn<(room: string, before: string) => Promise<void>>()
  if (context === 'paged') data.older = [{ roomId: 'r', before: 'q' }]
  data.rooms.push({ id: 'r', name: 'Project', leadId: 'a', participants: [{ memberId: 'a', ref }] })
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
    ref,
    choices: [{ id: 'w', name: 'Implement', approval: true, work: true, updatedAt: 1 }],
  })
  if (context === 'prior') {
    data.messages.unshift({ ...data.messages[0]!, id: 'prior', at: 0 })
    data.runs.unshift({ id: 'previous', origin: 'prior', messageId: 'prior', memberId: 'a', state: 'done', ref: other })
  }
  if (context === 'ambiguous')
    data.runs[0]!.choices!.push({ id: 'another', name: 'Inspect', approval: true, work: true, updatedAt: 1 })
  const act = vi.fn(async (_action: ChannelAction) => data)
  const rooms = roomAt(
    {
      data,
      loaded: true,
      act,
      earlier,
      error: false,
      drafts: {},
      setDrafts: vi.fn(),
      dialog: undefined,
      edit: vi.fn(),
    },
    'r',
  )
  const store = createPitterStore(fakeClient().client)
  const view = (list = spaces) => (
    <I18nProvider lang="en">
      <RoomView
        rooms={rooms}
        members={[
          {
            id: 'a',
            name: 'Editor',
            role: '',
            engine: 'claude',
            personality: DEFAULT_PERSONALITY,
            color: '#4B76D1',
            instructions: '',
            createdAt: 1,
          },
        ]}
        teams={[
          {
            id: 'team',
            name: 'Editors',
            memberIds: ['a'],
            leadId: 'a',
            defaultSpace: teamSpace,
            owns: '',
            color: 'green',
            pickUp: 'label',
            workflow: 'review',
            createdAt: 1,
          },
        ]}
        workflows={[
          {
            id: 'w',
            name: 'Implement',
            scope: 'team',
            ownerId: 'team',
            nodes: [],
            edges: [],
            on: true,
            updatedAt: 1,
          },
        ]}
        spaces={list}
        dmLocations={{ get: () => undefined, choose: vi.fn() }}
        selected={other}
        choose={vi.fn()}
        openSession={vi.fn()}
        store={store}
        openProcess={vi.fn()}
        configureRoom={vi.fn()}
        editMember={vi.fn()}
        openRoom={vi.fn()}
        skills={async () => []}
        reader={{ files: vi.fn(), visual: vi.fn() }}
        tools={{ list: vi.fn(), files: vi.fn(), act: vi.fn() }}
      />
    </I18nProvider>
  )
  const { rerender } = render(view())
  const button = screen.getByRole('button', { name: /Implement/ })
  const picker = screen.getByText('Change location').closest('details')!
  expect(picker.open).toBe(false)
  fireEvent.click(screen.getByText('Change location'))
  expect(picker.open).toBe(true)
  const select = screen.getByRole<HTMLSelectElement>('combobox')
  const pick = (label: string) =>
    fireEvent.change(select, {
      target: { value: screen.getByRole<HTMLOptionElement>('option', { name: label }).value },
    })
  return { act, earlier, button, select, pick, refresh: () => rerender(view(spaces.slice(0, 1))) }
}
const choose = { kind: 'choose', runId: 'run', workflowId: 'w' }
test.each([null, { hostId: 'local', worktreeId: 'gone' }])(
  'automatic shows a live team recommendation for %j and delegates to the server',
  (ref) => {
    const { act, button, select } = fixture(ref)
    expect(select.selectedOptions[0]?.textContent).toBe('Automatic · Project / main')
    fireEvent.click(button)
    expect(act).toHaveBeenCalledWith({ ...choose, workspace: undefined })
  },
)
test('another worktree sends both IDs and clears the fresh flag', () => {
  const { act, button, pick } = fixture()
  pick('Start in a separate folder')
  fireEvent.click(button)
  expect(act).toHaveBeenLastCalledWith({ ...choose, workspace: undefined, fresh: true })
  pick('Other / main')
  fireEvent.click(button)
  expect(act).toHaveBeenLastCalledWith({ ...choose, workspace: other })
})
test('losing an explicit location cannot silently launch in a different worktree', () => {
  const { act, button, pick, refresh, select } = fixture()
  pick('Other / main')
  refresh()
  fireEvent.click(button)
  expect(act).not.toHaveBeenCalled()
  fireEvent.change(select, { target: { value: '' } })
  fireEvent.click(button)
  expect(act).toHaveBeenCalledWith({ ...choose, workspace: undefined })
})

test('the thread takes precedence over the team default', () => {
  const { select } = fixture(null, 'prior')
  expect(select.selectedOptions[0]?.textContent).toContain('Other / main')
})
test('unresolved choices do not borrow the tab or another procedure location', () => {
  const { select, button, act } = fixture(null, 'ambiguous')
  expect(select.selectedOptions[0]?.textContent).toBe('Automatic')
  fireEvent.click(button)
  expect(act).toHaveBeenCalledWith({ ...choose, workspace: undefined })
})

test('switching room tabs preserves the history cursor without requesting a page', () => {
  const { earlier } = fixture(null, 'paged')
  const load = { name: 'Load earlier messages' }
  fireEvent.click(screen.getByRole('tab', { name: 'Delegated work' }))
  expect(screen.queryByRole('button', load)).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: 'Chat' }))
  expect(earlier).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', load))
  expect(earlier.mock.calls).toEqual([['r', 'q']])
})

test('older pages survive polling without duplicating roots or applying stale cursors', () => {
  const row = (at: number) => ({
    id: String(at),
    at,
    roomId: 'r',
    threadId: '1',
    author: null,
    name: '',
    text: '',
    targets: [],
  })
  const data = { ...emptyChannels(), messages: [row(1), row(4), row(5)], older: [{ roomId: 'r', before: '4' }] }
  const page = { messages: [row(1), row(2), row(3)], revision: data.revision, before: null }
  const loaded = prependPage(data, 'r', '4', page)
  expect(prependPage(loaded, 'r', '4', page)).toBe(loaded)
  const next = { ...data, messages: [row(1), row(5), row(6)], older: [{ roomId: 'r', before: '5' }] }
  const merged = keepPages(loaded, next, new Set(['r']))
  expect(merged.messages.map((m) => m.at)).toEqual([1, 2, 3, 4, 5, 6])
  expect(merged.older).toEqual([])
  expect(keepPages(data, next, new Set())).toBe(next)
})
