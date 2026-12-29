import type { AgentSummary, HostSummary } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { AgentStatusWatcher } from '../src/agents/agent-status.js'
import type { LocalSessions } from '../src/agents/local-session.js'

const host = (id: string, state: HostSummary['state'] = 'connected'): HostSummary => ({
  id,
  name: id,
  isLocal: false,
  state,
})
const sum = (sessionId: string, status: AgentSummary['status'] = 'idle', updatedAt = 1): AgentSummary => ({
  hostId: 'h1',
  sessionId,
  worktreeId: 'wt-1',
  agent: 'claude',
  status,
  title: sessionId,
  updatedAt,
})
const tick = () => new Promise((r) => setTimeout(r, 0))

function setup(terminals?: (hostId: string) => AgentSummary[]) {
  const events: { hostId: string; sessions: string[]; available: string[] }[] = []
  let list: AgentSummary[] = []
  const listeners = new Set<Parameters<LocalSessions['subscribe']>[0]>()
  const w = new AgentStatusWatcher({
    local: {
      list: () => list,
      available: async () => ['claude', 'codex'],
      subscribe(fn) {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
    },
    ...(terminals ? { terminals } : {}),
    hidden: (s) => s.sessionId === 'private',
  })
  function replace(next: AgentSummary[], ended?: string) {
    list = next
    for (const fn of listeners)
      fn(
        ended
          ? { v: 1, type: 'agent.ended', hostId: 'h1', sessionId: ended, reason: 'closed' }
          : { v: 1, type: 'agent.items', hostId: 'h1', sessionId: 'a', items: [], removed: [] },
      )
  }
  w.on('agents', (hostId: string, sessions: AgentSummary[], available: string[]) =>
    events.push({ hostId, sessions: sessions.map((s) => s.sessionId), available }),
  )
  return { replace, w, events, listeners }
}

test('follows local state, hides private chats and releases the subscription on disconnect', async () => {
  const { w, replace, listeners, events } = setup()
  w.sync([host('h1'), host('h2', 'disconnected')])
  await tick()
  expect(w.ready('h1')).toBe(true)
  expect(w.ready('h2')).toBe(false)
  expect(listeners.size).toBe(1)
  replace([sum('a'), sum('private', 'working', 2)])
  expect(events.at(-1)).toEqual({ hostId: 'h1', sessions: ['private', 'a'], available: ['claude', 'codex'] })
  expect(w.list('h1')[0]?.hidden).toBe(true)
  expect(w.find('h1', 'private')?.status).toBe('working')
  const gone: string[] = []
  w.on('removed', (_host, ids: string[]) => gone.push(...ids))
  replace([sum('a')], 'private')
  expect(gone).toEqual(['private'])
  w.sync([])
  expect(listeners.size).toBe(0)
  expect(w.ready('h1')).toBe(false)
  expect(w.list('h1')).toEqual([])
})

test('merges terminal agents with chat sessions and keeps them when chat disconnects', async () => {
  const terminals: Record<string, AgentSummary[]> = {}
  const { replace, w, events } = setup((hostId) => terminals[hostId] ?? [])
  w.sync([host('h1')])
  await tick()
  replace([sum('a', 'idle', 1)])
  terminals.h1 = [sum('krill:s1', 'working', 5)]
  w.refresh('h1')
  expect(events.at(-1)?.sessions).toEqual(['krill:s1', 'a'])
  // find is used to look up the chat to send a message to. A terminal cannot be sent to as a chat.
  expect(w.find('h1', 'krill:s1')).toBeUndefined()
  expect(w.find('h1', 'a')?.status).toBe('idle')
  const count = events.length
  w.refresh('h1')
  expect(events).toHaveLength(count)
  w.sync([host('h1', 'disconnected')])
  expect(events.at(-1)?.sessions).toEqual(['krill:s1'])
  expect(w.hosts()).toEqual(['h1'])
  terminals.h1 = []
  w.refresh('h1')
  expect(events.at(-1)?.sessions).toEqual([])
  expect(w.hosts()).toEqual([])
})
test('screen connections share one subscription and release it after the last close', () => {
  const { w } = setup()
  const before = w.listenerCount('agents')
  const seen: number[] = []
  const close = Array.from({ length: 20 }, (_, i) => w.watchScreen(() => seen.push(i)))
  expect(w.listenerCount('agents')).toBe(before + 1)
  w.emit('agents', 'h1', [sum('a')], [])
  expect(seen).toEqual(close.map((_, i) => i))
  seen.length = 0
  for (const stop of close.slice(1)) stop()
  w.emit('agents', 'h1', [], [])
  expect(seen).toEqual([0])
  close[0]!()
  close[0]!()
  expect(w.listenerCount('agents')).toBe(before)
})

test('a new screen shares the running discovery but a later refresh checks again', async () => {
  let calls = 0
  const w = new AgentStatusWatcher({
    local: { list: () => [], subscribe: () => () => {}, available: async () => (++calls === 1 ? ['codex'] : []) },
  })
  w.sync([host('h1')])
  await w.reconcile('h1')
  expect(calls).toBe(1)
  expect(w.available('h1')).toEqual(['codex'])
  await w.reconcile('h1')
  expect(w.available('h1')).toEqual([])
  w.stopAll()
})

test('the first window can paint before discovery and closed hosts never launch a CLI', async () => {
  const painted = Promise.withResolvers<void>()
  let calls = 0
  const w = new AgentStatusWatcher({
    firstPaint: painted.promise,
    local: {
      list: () => [sum('saved')],
      subscribe: () => () => {},
      available: async () => {
        calls++
        return ['codex']
      },
    },
  })
  w.sync([host('h1'), host('h2')])
  await tick()
  expect(w.list('h1')[0]?.sessionId).toBe('saved')
  expect(calls).toBe(0)
  w.sync([host('h1')])
  painted.resolve()
  await w.reconcile('h1')
  expect(calls).toBe(1)
  expect(w.available('h1')).toEqual(['codex'])
  w.stopAll()
})
