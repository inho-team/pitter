import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi, afterEach } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { TeamRuns } from '../src/tasks/team-runs.js'

const cleanup: (() => void)[] = []
afterEach(() => {
  while (cleanup.length) cleanup.pop()!()
})
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'team-run-'))
  const db = openStore(dir)
  cleanup.push(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  let now = Date.now()
  const halt = vi.fn(async (_host: string, _id: string) => {})
  const runs = new TeamRuns(db, halt, () => now)
  const start = (limits = {}) =>
    runs.start(
      'h',
      'lead',
      ['a', 'b'].map((id) => ({ id, session: id, worktree: id })),
      limits,
    )
  return {
    dir,
    runs,
    halt,
    start,
    advance: () => {
      now += 60001
    },
  }
}

test('only one team member claims an open task across concurrent requests', async () => {
  const { start, runs } = setup()
  const { id } = start({ maxMemberTurns: 1 })
  runs.apply('h', 'lead', { op: 'create', id, title: 'Inspect API', body: 'Return the contract' })
  const results = await Promise.allSettled(
    ['a', 'b'].map(async (actor) => runs.apply('h', actor, { op: 'claim', id, task: 1 })),
  )
  expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
  expect(() => runs.apply('h', 'b', { op: 'update', id, task: 1, state: 'done' })).toThrow()
  runs.apply('h', 'a', { op: 'update', id, task: 1, state: 'released' })
  expect(() => runs.apply('h', 'a', { op: 'claim', id, task: 1 })).toThrow(/turn/i)
  runs.apply('h', 'b', { op: 'claim', id, task: 1 })
  expect(() => runs.apply('other', 'lead', { op: 'list', id })).toThrow()
  expect(() => runs.apply('h', 'stranger', { op: 'list', id })).toThrow()
  expect(() => runs.start('h', 'a', [{ id: 'c', session: 'c', worktree: 'c' }], {})).toThrow()
})

test('fanout checks all inboxes before delivery and acknowledgments release only the caller quota', () => {
  const { start, runs } = setup()
  expect(() => start({ maxMembers: 1 })).toThrow()
  expect(() => start({ maxParallelMembers: 1 })).toThrow()
  const { id } = start({ messagePayloadMaxBytes: 4, recipientUnreadMaxBytes: 5, maxMessagesPerRun: 2 })
  const send = (from: string, to: string, body: string) => runs.apply('h', from, { op: 'send', id, to, body })
  expect(() => send('a', '@all', 'hi')).toThrow()
  expect(() => send('a', 'b', '🦋!')).toThrow()
  send('lead', '@all', 'abcd')
  runs.apply('h', 'a', { op: 'ack', id, seq: 1 })
  expect(() => send('lead', '@all', 'hi')).toThrow()
  expect(runs.apply('h', 'a', { op: 'inbox', id })).toEqual([])
  expect(runs.apply('h', 'b', { op: 'inbox', id })).toMatchObject([{ seq: 1, body: 'abcd' }])
  send('b', 'a', 'hi')
  expect(() => send('a', '@lead', 'x')).toThrow()
})

test('wrap waits for acknowledgments, halts every session and keeps failed stops retryable', async () => {
  const { start, runs, halt } = setup()
  const { id } = start()
  runs.apply('h', 'lead', { op: 'wrap', id })
  await runs.answer('h', 'a', id, true)
  expect(halt).not.toHaveBeenCalled()
  halt.mockRejectedValueOnce(new Error('offline'))
  await expect(runs.answer('h', 'b', id, true)).rejects.toThrow()
  expect(halt).toHaveBeenCalledTimes(2)
  await runs.stop('h', 'lead', id)
  expect(runs.apply('h', 'lead', { op: 'list', id })).toMatchObject({ status: 'stopped' })
  expect(() => runs.apply('h', 'a', { op: 'send', id, to: 'b', body: 'late' })).toThrow()
})

test('deadline prevents new claims and sweeps both sessions without a poll', async () => {
  const { start, runs, halt, advance } = setup()
  const { id } = start({ maxWallClockMinutes: 1 })
  advance()
  expect(() => runs.apply('h', 'lead', { op: 'create', id, title: 'late', body: 'late' })).toThrow()
  await runs.sweep()
  expect(halt).toHaveBeenCalledTimes(2)
  expect(runs.apply('h', 'lead', { op: 'list', id })).toMatchObject({ status: 'stopped' })
})

test('separate SQLite connections racing a claim observe one winner and one conflict', async () => {
  const { dir, runs, start } = setup()
  const { id } = start()
  runs.apply('h', 'lead', { op: 'create', id, title: 'Review', body: 'Review the contract' })
  const children = ['a', 'b'].map((member) =>
    fork(new URL('./team-claim.ts', import.meta.url), [dir, id, member], { execArgv: ['--import', 'tsx'] }),
  )
  try {
    const ready = await Promise.all(children.map((child) => once(child, 'message')))
    expect(ready.map(([value]) => value)).toEqual(['ready', 'ready'])
    const replies = children.map((child) => once(child, 'message'))
    const exits = children.map((child) => once(child, 'exit'))
    for (const child of children) child.send('claim')
    const results = (await Promise.all(replies)).map(([value]) => value)
    expect(results.slice().sort()).toEqual(['Task is not open.', 'claimed'])
    const winner = results.indexOf('claimed') === 0 ? 'a' : 'b'
    expect(runs.apply('h', 'lead', { op: 'list', id })).toMatchObject({ tasks: [{ claimedBy: winner }] })
    expect(await Promise.all(exits)).toEqual([
      [0, null],
      [0, null],
    ])
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill()
  }
}, 20000)

test('run options cannot raise any hard ceiling or attach five workers at once', () => {
  const { runs, start } = setup()
  const ceilings = {
    maxMembers: 8,
    maxParallelMembers: 4,
    maxMessagesPerRun: 200,
    messagePayloadMaxBytes: 32768,
    recipientUnreadMaxBytes: 262144,
    maxWallClockMinutes: 60,
    maxMemberTurns: 100,
  }
  for (const [field, cap] of Object.entries(ceilings)) {
    expect(() => start({ [field]: cap + 1 })).toThrow(field)
    expect(runs.hasActive()).toBe(false)
  }
  const workers = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, session: id, worktree: id }))
  expect(() => runs.start('h', 'lead', workers, ceilings)).toThrow('Too many active members')
  expect(start().limits).toEqual({ ...ceilings, maxMembers: 4 })
})

test('a declined wrap clears prior votes before the next shutdown', async () => {
  const { runs, start, halt } = setup()
  const { id } = start()
  const wrap = () => runs.apply('h', 'lead', { op: 'wrap', id })
  wrap()
  await runs.answer('h', 'a', id, true)
  expect(await runs.answer('h', 'b', id, false)).toMatchObject({
    status: 'running',
    members: [{ accepted: false }, { accepted: false }],
  })
  wrap()
  await runs.answer('h', 'b', id, true)
  expect(halt).not.toHaveBeenCalled()
  expect(await runs.answer('h', 'a', id, true)).toMatchObject({ status: 'stopped' })
  expect(halt.mock.calls).toEqual([
    ['h', 'a', 'a'],
    ['h', 'b', 'b'],
  ])
})
