import { expect, test, vi } from 'vitest'
import { emptyChannels, type WorkCard, type VideoJob, type BrowserSpaceView } from '@pitter/protocol'
import { Live } from '../src/state/live'
import { EMPTY, applyMessage } from '../src/state/lists'
import { floorRows, floorState, retainFloor, watchFloor } from '../src/state/work-floor'
import { sessions } from './fixture'

const ref = { hostId: 'laptop', sessionId: 'release' }
const card: WorkCard = {
  ...ref,
  state: 'working',
  fileCount: 1,
  files: [{ path: '/private/project/src/app.ts', added: 3, removed: 1 }],
}
const rooms = emptyChannels()
const base = { ...EMPTY, sessions: sessions() }
const job: VideoJob = {
  id: 'v',
  kind: 'render',
  episode: '/project/episode.json',
  status: 'running',
  session: ref,
  createdAt: 0,
  progress: { frame: 4, total: 10 },
}
const space = {
  id: 'b',
  name: 'Docs',
  session: ref,
  state: 'agent',
  last: { site: 'example.test', at: 1, do: 'click' },
} as BrowserSpaceView

test('watching only receives summaries and leaving detaches the listener', () => {
  const live = new Live()
  const send = vi.fn(() => true)
  live.opened(send)
  send.mockClear()
  const receive = vi.fn()
  const stop = watchFloor(live, receive)
  const update = { v: 1, type: 'work.changed', cards: [card] } as const
  live.receive({ ...update, cards: [card] })
  stop()
  live.receive({ ...update, cards: [] })
  expect(receive).toHaveBeenCalledExactlyOnceWith([card])
  expect(send.mock.calls).toEqual([true, false].map((on) => [{ v: 1, type: 'work.watch', on }]))
})

test('questions outrank browser handoffs, render, recent browsing and files', () => {
  const browser = { available: true, spaces: [space] }
  const lists = { ...base, browser, videos: [job] }
  const handoff = { ...lists, browser: { available: true, spaces: [{ ...space, state: 'waiting' as const }] } }
  expect(floorRows(handoff, rooms, [{ ...card, state: 'attention', ask: 'Allow?' }], 2)).toMatchObject([
    { detail: 'Allow?', state: 'attention' },
  ])
  expect(floorRows(handoff, rooms, [card], 2)).toMatchObject([{ space: 'b', state: 'attention' }])
  expect(floorRows(lists, rooms, [card], 2)).toMatchObject([{ video: job }])
  expect(floorRows({ ...base, browser }, rooms, [card], 30000)[0]?.space).toBe('b')
  expect(floorRows({ ...base, browser }, rooms, [card], 30001)[0]?.detail).toBe('src/app.ts  +3 −1')
})

test('separate video jobs disappear when finished and terminal sessions keep their own action', () => {
  const lists = applyMessage(base, {
    v: 1,
    type: 'video.changed',
    jobs: [job, { ...job, id: 'done', status: 'done' }],
  } as Parameters<typeof applyMessage>[1])
  expect(floorRows(lists, rooms, [], 1)).toMatchObject([{ key: 'video:v' }])
  const terminal = { ...base, sessions: { laptop: [{ ...base.sessions.laptop![1]!, terminalId: 'tty' }] } }
  expect(floorRows(terminal, rooms, [card], 1)).toMatchObject([
    { terminal: 'tty', detail: 'Reading git log v0.3.0..v0.3.1' },
  ])
})

test('no raw command input leaks and state changes preserve order and identity', () => {
  const other = { ...card, sessionId: 'other', state: 'unknown' as const }
  const before = floorRows(base, rooms, [card, other], 1)
  const after = floorRows(base, rooms, [{ ...card, state: 'attention', ask: '{"command":"secret"}' }, other], 2)
  expect(after.map((r) => r.key)).toEqual(before.map((r) => r.key))
  expect(after[0]?.detail).toBe('')
  expect(after[1]?.state).toBe('unknown')
})

test('disconnected cards keep the last summary without counting live work or retaining removed sessions', () => {
  const before = floorRows(base, rooms, [{ ...card, startedAt: 1000 }], 65000)
  expect(before[0]?.duration).toBe('1:04')
  const gone = floorRows(EMPTY, rooms, [{ ...card, state: 'unknown' }], 70000)
  expect(retainFloor(gone, before, true)).toEqual([{ ...before[0], state: 'unknown', last: 'working' }])
  expect(retainFloor(before, before, false)[0]?.state).toBe('unknown')
  expect(retainFloor([], before, true)).toEqual([])
})

test('a question still counts as waiting for the person after the connection drops', () => {
  const asked = floorRows(base, rooms, [{ ...card, state: 'attention', ask: 'Allow?' }], 1)
  const dropped = retainFloor(asked, asked, false)
  const again = retainFloor(dropped, dropped, false)
  expect(dropped.map(floorState)).toEqual(['attention'])
  expect(again.map(floorState)).toEqual(['attention'])
})
