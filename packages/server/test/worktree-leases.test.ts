import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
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

test('a workflow waits for an existing ticket session through attention and starts once when idle', async () => {
  const session = { hostId: 'h', worktreeId: 'wt', sessionId: 'ticket-session' }
  const agent: AgentSummary = { ...session, status: 'working', agent: 'codex', title: 'Ticket', updatedAt: 1 }
  const watcher = Object.assign(new EventEmitter(), { reconcile: async () => {}, find: () => agent, ready: () => true })
  const owners = new SessionLeases(settings, watcher, [])
  try {
    owners.track(owners.acquire(session), session)
    const r = rig({ leases: { store: settings, detached: (lease, place) => owners.track(lease, place) } })
    const id = r.add([n('a', 'trigger.manual'), n('b', 'agent.assign', { who: 'm1' })], [e('a', 'b')])
    const run = r.engine.start(id)
    await flush()
    expect(r.sent).toHaveLength(0)
    agent.status = 'attention'
    watcher.emit('agents')
    await flush()
    expect(r.sent).toHaveLength(0)
    agent.status = 'idle'
    watcher.emit('agents')
    watcher.emit('agents')
    await flush()
    expect(r.sent).toHaveLength(1)
    r.engine.cancel(run)
  } finally {
    owners.close()
  }
})

test('a submitted terminal owns its exact handle through a restart and a partial poll', async () => {
  let status: AgentSummary['status'] = 'working'
  const watcher = Object.assign(new EventEmitter(), {
    reconcile: async () => {},
    ready: () => true,
    find: () => ({ status: 'idle' }) as AgentSummary,
    terminalStatus: (host: string, id: string) => (host === ref.hostId && id === 'term' ? status : undefined),
  })
  const values = new Map<string, unknown>()
  const store = {
    getSetting: <T>(name: string, fallback: T) => (values.get(name) as T) ?? fallback,
    setSetting: (name: string, value: unknown) => {
      values.set(name, value)
    },
  }
  const first = new SessionLeases(store, watcher, [])
  await first.terminal(
    ref,
    'term',
    () => true,
    async () => {},
  )
  first.close()
  const revived = new SessionLeases(store, watcher, [])
  try {
    const next = revived.acquire(ref)
    for (const phase of ['unknown', 'attention', 'working'] as const) {
      status = phase
      watcher.emit('agents')
      expect(next.held).toBe(false)
    }
    status = 'idle'
    watcher.emit('agents')
    expect(next.held).toBe(true)
  } finally {
    revived.close()
  }
})

test('a disconnected sender cannot launch later or consume a queued slot', async () => {
  const watcher = Object.assign(new EventEmitter(), {
    reconcile: async () => {},
    ready: () => true,
    find: () => undefined,
  })
  const owners = new SessionLeases(settings, watcher, [])
  try {
    const held = owners.acquire(ref)
    const send = vi.fn(async () => {})
    let current = true
    const pending = owners.dispatch(ref, () => current, send)
    const next = owners.acquire(ref)
    current = false
    held.release()
    await expect(pending).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
    expect(next.held).toBe(true)
  } finally {
    owners.close()
  }
})

test('only the active session can receive a follow-up ahead of other work', async () => {
  let status: AgentSummary['status'] = 'working'
  const watcher = Object.assign(new EventEmitter(), {
    reconcile: async () => {},
    ready: () => true,
    find: (_host: string, sessionId: string): AgentSummary => ({
      ...ref,
      sessionId,
      agent: 'codex',
      title: 'Review',
      status,
      updatedAt: 1,
    }),
  })
  const owners = new SessionLeases(settings, watcher, [])
  try {
    const worker = owners.acquire(ref)
    worker.sessionId = 'worker'
    const second = vi.fn(async () => {})
    const pending = owners.follow(ref.hostId, 'other', () => true, second)
    const upload = Promise.withResolvers<void>()
    const first = vi.fn(async () => upload.promise)
    const posting = owners.follow(ref.hostId, 'worker', () => true, first)
    expect(first).toHaveBeenCalledOnce()
    worker.release()
    upload.resolve()
    await posting
    expect(second).not.toHaveBeenCalled()
    status = 'idle'
    watcher.emit('agents')
    await pending
    expect(second).toHaveBeenCalledOnce()
  } finally {
    owners.close()
  }
})

test('a lost acknowledgement does not admit the next task until the terminal is idle', async () => {
  let status: AgentSummary['status'] = 'working'
  const watcher = Object.assign(new EventEmitter(), {
    reconcile: async () => {},
    ready: () => true,
    find: () => undefined,
    terminalStatus: () => status,
  })
  const owners = new SessionLeases(settings, watcher, [])
  try {
    const fail = new SendOutcomeUnknown('terminal.chat', undefined)
    await expect(
      owners.terminal(
        ref,
        'term',
        () => true,
        async () => {
          throw fail
        },
      ),
    ).rejects.toBe(fail)
    const next = owners.acquire(ref)
    expect(next.held).toBe(false)
    status = 'idle'
    watcher.emit('agents')
    expect(next.held).toBe(true)
  } finally {
    owners.close()
  }
})
