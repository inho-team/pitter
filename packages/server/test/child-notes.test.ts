import { expect, test } from 'vitest'
import { Drafts } from '../src/shared/terminal-draft.js'
import { ChildNotes } from '../src/terminals/child-notes.js'
import { session } from './fake-daemon.js'

function setup() {
  const writes: string[] = []
  const drafts = new Drafts()
  const notes = new ChildNotes(
    'h',
    drafts,
    async (id, text) => {
      writes.push(id + ' ' + text)
    },
    () => {},
  )
  const sessions = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) =>
    session(id, { worktreeId: 'w', agent: { state: 'working', at: 1 } }),
  )
  const human = (data: string) => drafts.human('h', 'krill:a', data, async () => {})
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  return { writes, notes, sessions, human, tick }
}

test('only transitions are typed, queued behind a real draft, without pressing Enter', async () => {
  const { notes, writes, sessions, human, tick } = setup()
  notes.set('b', 'a', sessions)
  await human('unfinished')
  const child = sessions[1]!
  for (const state of ['blocked', 'blocked', 'done', 'done', 'error', 'error'] as const) {
    child.agent = { state, at: 1, msg: 'unsafe\r' }
    notes.update(sessions)
  }
  await tick()
  expect(writes).toEqual([])
  await human('\r')
  await tick()
  expect(writes).toEqual(['krill:a [child b] blocked ', 'krill:a [child b] done ', 'krill:a [child b] error '])
  child.alive = false
  child.exitCode = 1
  notes.update(sessions)
  await tick()
  expect(writes).toHaveLength(3)
})

test('reparenting validates descendants, rejects cycles, shell targets and other worktrees', () => {
  const { notes, sessions } = setup()
  for (const [child, parent] of [
    ['b', 'a'],
    ['c', 'b'],
    ['d', 'c'],
    ['e', 'd'],
  ] as const)
    notes.set(child, parent, sessions)
  expect(() => notes.set('a', 'e', sessions)).toThrow()
  expect(() => notes.set('a', 'f', sessions)).toThrow()
  expect(() => notes.set('a', 'a', sessions)).toThrow()
  expect(() => notes.set('f', 'e', sessions)).toThrow()
  sessions[5]!.worktreeId = 'other'
  expect(() => notes.set('b', 'f', sessions)).toThrow()
  delete sessions[0]!.agent
  expect(() => notes.set('b', 'a', sessions)).toThrow()
  expect(notes.parent('b')).toBe('a')
})

test('unlink or parent exit cancels queued notes, and unlinked children do nothing', async () => {
  const { notes, writes, sessions, human, tick } = setup()
  notes.set('b', 'a', sessions)
  notes.set('c', 'a', sessions)
  await human('draft')
  for (const s of sessions.slice(1)) s.alive = false
  notes.update(sessions)
  notes.set('b', null, sessions)
  delete sessions[0]!.agent
  notes.update(sessions)
  await human('\x03')
  await tick()
  expect(writes).toEqual([])
  expect(notes.parent('c')).toBeUndefined()
})
