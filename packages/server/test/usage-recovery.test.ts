import { expect, test, vi } from 'vitest'
import { DEFAULT_SETTINGS, type AgentItem, type AgentSummary, type EngineUsage } from '@pitter/protocol'
import { AgentRelay } from '../src/agents/agent-relay.js'
import { fakeOrca } from './fake-orca.js'
import { UsageGate } from '../src/shared/usage-gate.js'
import { SendReceipts } from '../src/agents/send-receipts.js'
import { UsageRecovery } from '../src/agents/usage-recovery.js'

function setup(enabled = true) {
  const db = new Map<string, unknown>()
  const store = {
    pruneSendReceipts: vi.fn(),
    getSetting<T>(key: string, fallback: T): T {
      return db.has(key) ? (structuredClone(db.get(key)) as T) : fallback
    },
    setSetting(key: string, value: unknown) {
      db.set(key, structuredClone(value))
    },
  }
  const s: AgentSummary = {
    hostId: 'h',
    sessionId: 's',
    agent: 'codex',
    worktreeId: 'w',
    title: 'private',
    status: 'idle',
    updatedAt: 1900000000000,
  }
  const reset = s.updatedAt + 120000
  const clock = { now: s.updatedAt }
  const now = () => clock.now
  const gate = new UsageGate(() => DEFAULT_SETTINGS.usage, now)
  const items = new Map<string, AgentItem>([
    ['prompt', { id: 'prompt', kind: 'user', text: 'private', revision: 1 }],
    ['cut', { id: 'cut', kind: 'turn', label: 'failed', revision: 2 }],
    ['fact', { id: 'fact', kind: 'status', turnId: 'cut', reason: 'usage_limit', resetsAt: reset, revision: 1 }],
  ])
  const sent = vi.fn()
  const notify = vi.fn()
  const usage: EngineUsage = { engine: 'codex', status: 'ok', windows: [{ kind: 'session', usedPercent: 1 }] }
  const o: ConstructorParameters<typeof UsageRecovery>[0] = {
    now,
    store,
    receipts: new SendReceipts(store),
    enabled: () => enabled,
    summary: () => s,
    supported: () => true,
    exhausted: (h, e) => gate.exhausted(h, e),
    native: async () => false,
    load: async () => ({ failedItemId: 'cut', working: false, asks: 0, queued: 0, background: 0, fence: 3 }),
    refresh: vi.fn(async () => [{ ...usage, updatedAt: now() }]),
    send: async (target, fence, check) => {
      await check()
      sent(target, fence)
    },
    notify,
    update: () => {},
  }
  const worker = new UsageRecovery(o)
  const observe = () => worker.observe('h', 's', items, false, true)
  const due = () => {
    clock.now = reset + 60000
  }
  return { db, store, s, reset, clock, gate, items, sent, notify, usage, o, worker, observe, due }
}

test('uses only fresh exhausted windows for the same engine and prefers their reset to text', () => {
  const { gate, usage, reset, clock, items, observe } = setup()
  items.delete('fact')
  const windows = [{ kind: 'session' as const, usedPercent: 100, resetsAt: reset + 1 }]
  gate.set('h', [{ ...usage, windows, updatedAt: clock.now - 900001 }])
  expect(observe()).toEqual([])
  gate.set('h', [{ ...usage, windows, engine: 'claude', updatedAt: clock.now }])
  expect(observe()).toEqual([])
  gate.set('h', [{ ...usage, windows, updatedAt: clock.now }])
  expect(observe()[0]).toMatchObject({
    reason: 'usage_limit',
    engine: 'codex',
    resetsAt: reset + 1,
    recovery: 'pending',
  })
})
test('preserves a single wake across restart and concurrent ticks without storing private content', async () => {
  const { db, observe, worker, clock, reset, o, store, sent, notify } = setup()
  expect(observe()[0]).toMatchObject({ recovery: 'pending', resetsAt: reset })
  clock.now = reset + 59999
  await worker.tick()
  expect(o.refresh).not.toHaveBeenCalled()
  worker.close()
  const next = new UsageRecovery({ ...o, receipts: new SendReceipts(store) })
  clock.now++
  await Promise.all([next.tick(), next.tick()])
  expect(o.refresh).toHaveBeenCalledOnce()
  expect(sent).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ hostId: 'h', sessionId: 's', itemId: 'cut' }),
    3,
  )
  expect(notify.mock.calls).toEqual([
    ['resuming', 'codex'],
    ['sent', 'codex'],
  ])
  expect(notify.mock.invocationCallOrder[0]).toBeLessThan(sent.mock.invocationCallOrder[0]!)
  expect(JSON.stringify([...db])).not.toContain('private')
  await new UsageRecovery(o).tick()
  expect(sent).toHaveBeenCalledOnce()
})
test('opt-in is required and explicit retry consumes the same turn once', async () => {
  const { observe, worker, due, sent } = setup(false)
  expect(observe()[0]).toMatchObject({ recovery: 'off', retryLimit: true })
  due()
  await worker.tick()
  expect(sent).not.toHaveBeenCalled()
  await worker.retry('h', 's', 'cut')
  await expect(worker.retry('h', 's', 'cut')).rejects.toThrow()
  expect(sent).toHaveBeenCalledOnce()
})
test.each([
  'working',
  'native',
  'scheduled',
  'cancelled',
  'stale turn',
  'user',
  'unsupported',
  'opt out',
  'unreadable',
  'queued',
  'wrong workspace',
])('blocks %s', async (mode) => {
  const { o, s, reset, worker, observe, due, sent } = setup()
  if (mode === 'unsupported') o.supported = () => false
  observe()
  if (mode === 'working') s.status = 'working'
  if (mode === 'native') o.native = async () => true
  if (mode === 'scheduled' || mode === 'cancelled') {
    s.usageLimitContinue = { turnItemId: 'cut', resetsAt: reset, state: mode }
    worker.status(s)
  }
  if (mode === 'unreadable')
    o.native = async () => {
      throw new Error('offline')
    }
  if (mode === 'opt out') o.enabled = () => false
  if (mode === 'wrong workspace') s.worktreeId = 'other'
  if (mode === 'stale turn' || mode === 'queued') {
    const load = o.load
    o.load = async (t) => ({ ...(await load(t)), ...(mode === 'queued' ? { queued: 1 } : { failedItemId: 'other' }) })
  }
  if (mode === 'user') worker.supersede('h', 's', true)
  due()
  await worker.tick()
  expect(sent).not.toHaveBeenCalled()
})
test('a user message arriving during checkpoint capture cancels admission', async () => {
  const { o, worker, observe, due, sent, items } = setup()
  observe()
  const send = o.send
  o.send = async (...args) => {
    items.set('new', { id: 'new', kind: 'user', revision: 1 })
    observe()
    await send(...args)
  }
  due()
  await worker.tick()
  expect(sent).not.toHaveBeenCalled()
})
test('stale and full usage delay by five minutes each', async () => {
  const { o, worker, observe, due, sent, usage, clock } = setup()
  observe()
  due()
  const fresh = o.refresh
  o.refresh = async () => [{ ...usage, updatedAt: clock.now - 900001 }]
  await worker.tick()
  o.refresh = fresh
  clock.now += 299999
  await worker.tick()
  expect(fresh).not.toHaveBeenCalled()
  usage.windows[0]!.usedPercent = 100
  clock.now++
  await worker.tick()
  expect(sent).not.toHaveBeenCalled()
  usage.windows[0]!.usedPercent = 1
  clock.now += 300000
  await worker.tick()
  expect(sent).toHaveBeenCalledOnce()
})
test('unknown outcomes and repeated limits never trigger a second automatic attempt', async () => {
  const { o, worker, observe, due, sent, clock, s, notify } = setup()
  observe()
  o.send = async () => {
    sent()
    throw new Error('unknown')
  }
  due()
  await worker.tick()
  expect(notify).toHaveBeenLastCalledWith('stopped', 'codex')
  const next = new UsageRecovery(o)
  s.usageLimitContinue = { turnItemId: 'next', resetsAt: clock.now + 120000, state: 'off' }
  next.status(s)
  clock.now += 180000
  await next.tick()
  expect(sent).toHaveBeenCalledOnce()
})
test('does not schedule old history, child turns or unknown resets', async () => {
  const { o, items, worker, due, sent } = setup()
  items.get('fact')!.resetsAt = undefined
  expect(worker.observe('h', 's', items, false, true)[0]).toMatchObject({ recovery: 'off' })
  items.get('cut')!.childTurn = true
  expect(worker.observe('h', 's', items, false, true)).toEqual([])
  due()
  await worker.tick()
  expect(o.refresh).not.toHaveBeenCalled()
  expect(sent).not.toHaveBeenCalled()
})

test('an idle structured session can recover without a viewer, but never a terminal', async () => {
  const { s, worker, reset, due, sent } = setup()
  s.usageLimitContinue = { turnItemId: 'cut', resetsAt: reset, state: 'off' }
  worker.status({ ...s, terminalId: 'tty', sessionId: 'tty' })
  worker.status(s)
  due()
  await worker.tick()
  expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionId: 's' }), 3)
})
test('a host taking ownership during capture prevents sending', async () => {
  const { o, worker, observe, due, sent } = setup()
  observe()
  const send = o.send
  o.send = async (...args) => {
    o.native = async () => true
    await send(...args)
  }
  due()
  await worker.tick()
  expect(sent).not.toHaveBeenCalled()
})
test('loading a historical failure does not opt it into automatic continuation', async () => {
  const { worker, items, due, sent } = setup()
  expect(worker.observe('h', 's', items, false, false)[0]).toMatchObject({ recovery: 'off' })
  due()
  await worker.tick()
  expect(sent).not.toHaveBeenCalled()
})

test('the relay publishes one decorated turn and accepts a retry only from an attached viewer', async () => {
  const { o, worker, items, sent } = setup(false)
  const fake = fakeOrca()
  const relay = new AgentRelay({
    deps: fake.deps,
    connection: () => ({}),
    capabilities: () => ['agent-session.subscribe-installs-host.v1'],
    clientId: 'test',
    log: () => {},
  })
  relay.recovery = worker
  o.update = (h, s) => relay.updateUsage(h, s)
  const viewer = { send: vi.fn(), bufferedAmount: () => 0 }
  await relay.attach(viewer, 'h', 's')
  const sink = fake.agentStreams[0]!.sink
  sink.onPage({ items: [items.get('prompt')!], working: true, fence: 3 })
  sink.onBatch({ items: [items.get('cut')!, items.get('fact')!], removed: [], working: false })
  const frame = viewer.send.mock.calls.at(-1)?.[0]
  expect(frame.items.filter((i: AgentItem) => i.kind === 'turn')).toEqual([
    expect.objectContaining({ id: 'cut', reason: 'usage_limit', retryLimit: true }),
  ])
  await expect(relay.retryLimit({ ...viewer }, 'h', 's', 'cut')).rejects.toThrow()
  await expect(relay.retryLimit(viewer, 'h', 's', 'wrong')).rejects.toThrow()
  expect(sent).not.toHaveBeenCalled()
  await relay.retryLimit(viewer, 'h', 's', 'cut')
  expect(sent).toHaveBeenCalledOnce()
  expect(viewer.send.mock.calls.at(-1)?.[0].items[0]).toMatchObject({ recovery: 'sent' })
  relay.detach(viewer, 'h', 's')
})
