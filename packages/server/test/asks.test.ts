import type { AgentItem, AgentSummary, PendingAsk } from '@pitter/protocol'
import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'
import { agentViews } from './agent-view-fixture.js'
import { AskWatcher } from '../src/agents/asks.js'

afterEach(() => void vi.useRealTimers())

const approval = (id: string, state: 'pending' | 'resolved' = 'pending', revision = 1): AgentItem => ({
  id,
  revision,
  kind: 'approval',
  approval: { title: 'git push', options: [{ id: 'ok', label: 'Allow', intent: 'allow' }], state },
})
const session = (sessionId: string, more: Partial<AgentSummary> = {}): AgentSummary => ({
  hostId: 'h',
  sessionId,
  worktreeId: 'w',
  agent: 'claude',
  status: 'attention',
  title: sessionId,
  updatedAt: 0,
  ...more,
})

function setup() {
  const relay = agentViews()
  let list: AgentSummary[] = []
  const watcher = Object.assign(new EventEmitter(), { hosts: () => ['h'], list: () => list })
  const got: PendingAsk[][] = []
  const asks = new AskWatcher({ watcher, relay, log: () => {} })
  const set = (next: AgentSummary[]) => {
    list = next
    watcher.emit('agents', 'h', next, [])
  }
  const settle = () => new Promise((r) => setTimeout(r, 0))
  return { relay, asks, got, set, settle }
}
const ids = (asks: PendingAsk[] | undefined) => asks?.map((a) => `${a.sessionId}/${a.item.id}`)

test('subscribes to sessions that need an answer only while a screen is watching, and gives only the waiting items', async () => {
  const t = setup()
  t.set([session('a')])
  expect(t.relay.streams).toHaveLength(0)
  const stop = t.asks.watch((a) => t.got.push(a))
  await t.settle()
  expect(t.got).toEqual([[]])
  const sink = t.relay.streams[0]!
  sink.snapshot([
    { id: 'u', revision: 1, kind: 'user', text: 'please do it' },
    approval('old', 'resolved'),
    approval('p'),
  ])
  expect(ids(t.got.at(-1))).toEqual(['a/p'])
  const n = t.got.length
  sink.update([{ id: 'x', revision: 1, kind: 'assistant', text: '…' }])
  expect(t.got).toHaveLength(n)
  sink.update([approval('p', 'resolved', 2), approval('q')])
  expect(ids(t.got.at(-1))).toEqual(['a/q'])
  stop()
  expect(t.relay.streams[0]!.closed).toBe(true)
})

test('does not subscribe to answered sessions or terminal agents', async () => {
  const t = setup()
  t.asks.watch((a) => t.got.push(a))
  t.set([session('a'), session('term', { terminalId: 'term' }), session('b', { status: 'working' })])
  await t.settle()
  expect(t.relay.streams.map((s) => s.sessionId)).toEqual(['a'])
  t.relay.streams[0]!.snapshot([approval('p')])
  t.set([session('a', { status: 'working' })])
  expect(t.got.at(-1)).toEqual([])
  expect(t.relay.streams[0]!.closed).toBe(true)
})

test('drops a session from the list when its subscription breaks and attaches again; a second screen gets the current list at once', async () => {
  vi.useFakeTimers()
  const t = setup()
  t.set([session('a')])
  t.asks.watch((a) => t.got.push(a))
  await vi.advanceTimersByTimeAsync(0)
  t.relay.streams[0]!.snapshot([approval('p')])
  const late: PendingAsk[][] = []
  t.asks.watch((a) => late.push(a))
  expect(ids(late[0])).toEqual(['a/p'])
  t.relay.streams[0]!.end()
  expect(t.got.at(-1)).toEqual([])
  await vi.advanceTimersByTimeAsync(3000)
  expect(t.relay.streams).toHaveLength(2)
})
