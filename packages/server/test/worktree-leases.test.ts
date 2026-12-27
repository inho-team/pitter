import { rig, n, e, flush } from './workflow-engine-rig.js'
import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import { WorktreeLease, leased, reserveRemoval } from '../src/storage/team-worktrees.js'
import { SessionLeases } from '../src/app/session-leases.js'
import type { AgentSummary } from '@pitter/protocol'

const ref = { hostId: 'local', worktreeId: 'tree' }
const settings = { getSetting: <T>(_key: string, fallback: T) => fallback, setSetting: () => {} }
test('the lease queue skips canceled requests, isolates hosts and excludes removal in both directions', async () => {
  const first = new WorktreeLease(settings, ref)
  const cancel = new AbortController()
  const second = new WorktreeLease(settings, ref, cancel.signal)
  const third = new WorktreeLease(settings, ref)
  const remote = new WorktreeLease(settings, { ...ref, hostId: 'remote' })
  expect([first.held, second.held, third.held, remote.held]).toEqual([true, false, false, true])
  expect(reserveRemoval(settings, 'local', 'tree')).toBeUndefined()
  cancel.abort()
  await second.ready
  expect(third.held).toBe(false)
  first.release()
  await third.ready
  expect(third.held).toBe(true)
  third.release()
  remote.release()
  const finish = reserveRemoval(settings, 'local', 'tree')
  expect(() => new WorktreeLease(settings, ref)).toThrow(/removal/)
  finish?.()
  expect(leased(settings, 'local', 'tree')).toBe(false)
})
test('a missing session needs a confirmed list or expiry', () => {
  vi.useFakeTimers()
  let ready = false
  const find = vi.fn<() => AgentSummary | undefined>()
  const watcher = Object.assign(new EventEmitter(), { reconcile: async () => {}, find, ready: () => ready })
  const tickets = new SessionLeases(settings, watcher, [])
  try {
    const session = { ...ref, sessionId: 'one' }
    tickets.track(tickets.acquire(ref), session, true)
    vi.advanceTimersByTime(35000)
    expect(leased(settings, 'local', 'tree')).toBe(true)
    ready = true
    watcher.emit('agents')
    vi.advanceTimersByTime(25000)
    expect(leased(settings, 'local', 'tree')).toBe(true)
    ready = false
    watcher.emit('agents')
    ready = true
    watcher.emit('agents')
    vi.advanceTimersByTime(30000)
    expect(leased(settings, 'local', 'tree')).toBe(false)
    ready = false
    tickets.track(tickets.acquire(ref), session)
    vi.advanceTimersByTime(3600000)
    expect(leased(settings, 'local', 'tree')).toBe(false)
  } finally {
    tickets.close()
    vi.useRealTimers()
  }
})

test('a canceled workflow keeps the tree reserved until the dispatched agent is idle', async () => {
  const session = { hostId: 'h', worktreeId: 'wt', sessionId: 's-m1' }
  const agent: AgentSummary = { ...session, status: 'working', agent: 'codex', title: 'Review', updatedAt: 1 }
  const watcher = Object.assign(new EventEmitter(), { reconcile: async () => {}, find: () => agent, ready: () => true })
  const owners = new SessionLeases(settings, watcher, [])
  try {
    const r = rig({ leases: { store: settings, detached: (lease, place) => owners.track(lease, place) } })
    const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
    const run = r.engine.start(id)
    await flush()
    expect(r.sent).toHaveLength(1)
    r.engine.cancel(run)
    const next = owners.acquire(session)
    expect(next.held).toBe(false)
    agent.status = 'idle'
    watcher.emit('agents')
    expect(next.held).toBe(true)
  } finally {
    owners.close()
  }
})
