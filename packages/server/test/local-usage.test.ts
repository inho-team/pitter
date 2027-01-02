import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, onTestFinished, vi } from 'vitest'
import { directSend } from '../src/cli/direct-send.js'
import { LocalSessions } from '../src/agents/local-session.js'
import type { LocalProvider } from '../src/agents/local-provider.js'
import { AgentUsage, blocked, warning } from '../src/hosts/agent-usage.js'
import { openStore } from '../src/storage/store.js'

const create = {
  type: 'agent.create',
  v: 1,
  hostId: 'host',
  worktreeId: 'folder',
  agent: 'fake',
  reqId: 'start',
  text: 'private text',
} as const
const budget = { op: 'budget', period: 'day', estimateCents: 20, limitCents: 20, warnCents: 20 } as const

function fixture(run: LocalProvider['run']) {
  const root = mkdtempSync(join(tmpdir(), 'pitter-usage-'))
  const provider = { id: 'fake', available: vi.fn(async () => true), run: vi.fn(run) }
  const notify = vi.fn()
  function open() {
    const store = openStore(root)
    const ledger = new AgentUsage(store, notify)
    const sessions = new LocalSessions({ store, providers: [provider], resolve: () => root })
    sessions.meter(ledger, () => ({ bot: { id: 'member', name: 'Writer' }, project: { id: 'project', name: 'Guide' } }))
    return {
      store,
      sessions,
      ledger,
      close: () => {
        sessions.dispose()
        store.close()
      },
    }
  }
  let current = open()
  onTestFinished(() => {
    current.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    ...current,
    provider,
    notify,
    restart: () => {
      current.close()
      current = open()
      return current
    },
  }
}

test('the last allowance is reserved once, even with concurrent sockets, duplicate usage events and restart', async () => {
  const { sessions, ledger, provider, notify, restart } = fixture(async (t) => {
    t.connected('chat')
    t.started('turn')
    t.usage({ input: 5, output: 1 })
    t.usage({ input: 5, output: 2 })
  })
  ledger.configure(budget)
  provider.available.mockResolvedValueOnce(false)
  await expect(sessions.create(create)).rejects.toThrow('not available')
  expect(ledger.report().attempts).toBe(0)
  const [id, replay, blockedStart] = await Promise.allSettled([
    sessions.create(create),
    sessions.create(create),
    sessions.create({ ...create, reqId: 'other' }),
  ])
  expect(id.status).toBe('fulfilled')
  expect(replay).toEqual(id)
  expect(blockedStart).toMatchObject({ status: 'rejected', reason: { message: blocked } })
  expect(sessions.list('host')).toHaveLength(1)
  expect(notify).toHaveBeenCalledExactlyOnceWith(warning)
  const next = restart()
  await next.sessions.create(create)
  expect(provider.run).toHaveBeenCalledOnce()
  expect(next.ledger.report()).toMatchObject({
    attempts: 1,
    providerTokens: 7,
    missingTokenCounts: 0,
    groups: [{ bot: 'Writer', project: 'Guide', unknown: 0, inputBytes: 12 }],
  })
  expect(JSON.stringify(next.ledger.report())).not.toContain('private text')
})

test('a blocked queue pauses intact, replays once after a reset and records confirmed cancellation', async () => {
  const first = Promise.withResolvers<void>()
  const { sessions, ledger, provider } = fixture(async (t) => {
    t.connected('chat')
    t.started(t.providerId ? 'second' : 'first')
    if (!t.providerId) return first.promise
    await new Promise<void>((_, reject) => t.signal.addEventListener('abort', () => reject(t.signal.reason)))
  })
  ledger.configure(budget)
  const sessionId = await sessions.create(create)
  const message = { hostId: 'host', sessionId, requestId: 'task', text: 'queued' }
  await sessions.submitAutomation(message)
  await sessions.submitAutomation(message)
  expect(ledger.report().attempts).toBe(1)
  first.resolve()
  await vi.waitFor(() =>
    expect(sessions.snapshot('host', sessionId).queue).toMatchObject({ paused: true, messages: [{ text: 'queued' }] }),
  )
  expect(provider.run).toHaveBeenCalledOnce()
  ledger.configure(null)
  await sessions.changeQueue({ hostId: 'host', sessionId, action: { op: 'resume' } }, (t) => t)
  sessions.stop({ v: 1, type: 'agent.stop', hostId: 'host', sessionId, turnId: 'second' })
  await expect(sessions.waitAutomation({ ...message, timeoutMs: 1000 })).resolves.toMatchObject({ status: 'canceled' })
  await sessions.submitAutomation(message)
  expect(provider.run).toHaveBeenCalledTimes(2)
  expect(ledger.report()).toMatchObject({ attempts: 2, groups: [{ unknown: 0, canceled: 1, failures: 0 }] })
})

test('provider launch failures count and an interrupted running turn remains unknown after restart', async () => {
  const { sessions, ledger, restart } = fixture(async (t) => {
    if (t.text === create.text) throw new Error('offline')
    t.connected('chat')
    t.started('turn')
    await new Promise<void>((resolve) => t.signal.addEventListener('abort', () => resolve()))
  })
  await sessions.create(create)
  await vi.waitFor(() => expect(ledger.report().groups[0]?.failures).toBe(1))
  await sessions.create({ ...create, reqId: 'retry', text: 'retry' })
  expect(restart().ledger.report()).toMatchObject({
    attempts: 2,
    missingTokenCounts: 2,
    groups: [{ failures: 1, unknown: 1 }],
  })
})

test('disabling provider history keeps budget reservations without retaining token totals', async () => {
  const { sessions, ledger, store, restart } = fixture(async (t) => {
    t.connected('chat')
    t.started('turn')
    t.usage({ input: 5, output: 2 })
  })
  store.setSetting('local-usage.enabled.fake', false)
  ledger.configure(budget)
  await sessions.create(create)
  await vi.waitFor(() => expect(sessions.list('host')[0]?.status).toBe('idle'))
  const next = restart()
  expect(next.ledger.report()).toMatchObject({ attempts: 1, providerTokens: null, missingTokenCounts: 1 })
  await expect(next.sessions.create({ ...create, reqId: 'next' })).rejects.toThrow(blocked)
})

test('only a local decision can admit one extra direct send and it still counts', async () => {
  const { sessions, ledger, provider } = fixture(async (t) => {
    t.connected('chat')
    t.started('turn')
  })
  ledger.configure(budget)
  const sessionId = await sessions.create(create)
  await vi.waitFor(() => expect(ledger.report().groups[0]?.unknown).toBe(0))
  const q = { from: { here: { cwd: '/work', real: '/work' } }, requestId: 'extra', body: 'draft' }
  const signal = new AbortController().signal
  const wait = vi.fn(async () => 'approved' as const)
  const send = () => sessions.submitAutomation({ hostId: 'host', sessionId, requestId: q.requestId, text: q.body })
  await expect(send()).rejects.toMatchObject({ data: { delivery: 'budget_exceeded' } })
  await expect(directSend(sessionId, q, false, { wait }, signal, send)).rejects.toThrow()
  await expect(
    directSend(sessionId, { ...q, from: { ...q.from, me: 'bot' } }, true, { wait }, signal, send),
  ).rejects.toThrow()
  expect(wait).not.toHaveBeenCalled()
  await expect(directSend(sessionId, q, true, { wait: async () => 'denied' }, signal, send)).rejects.toThrow()
  await expect(directSend(sessionId, q, true, { wait }, signal, send)).resolves.toMatchObject({ status: 'submitted' })
  expect(wait).toHaveBeenCalledWith(expect.objectContaining({ localOnly: true }))
  await vi.waitFor(() => expect(ledger.report().groups[0]?.unknown).toBe(0))
  await expect(
    sessions.submitAutomation({ hostId: 'host', sessionId, requestId: 'later', text: 'next' }),
  ).rejects.toThrow(blocked)
  expect(ledger.report().attempts).toBe(2)
  expect(provider.run).toHaveBeenCalledTimes(2)
})

test('an approved request cannot ride the queue or authorize another request', async () => {
  const first = Promise.withResolvers<void>()
  const { sessions, ledger, provider } = fixture(async (t) => {
    t.connected('chat')
    t.started('turn')
    await first.promise
  })
  ledger.configure(budget)
  const sessionId = await sessions.create(create)
  const q = { from: { here: { cwd: '/work', real: '/work' } }, requestId: 'once', body: 'extra' }
  const send = (requestId: string) => sessions.submitAutomation({ hostId: 'host', sessionId, requestId, text: q.body })
  const approve = (requestId: string) =>
    directSend(sessionId, q, true, { wait: async () => 'approved' }, new AbortController().signal, () =>
      send(requestId),
    )
  await expect(approve('once')).rejects.toThrow('Wait for the current reply')
  first.resolve()
  await vi.waitFor(() => expect(ledger.report().groups[0]?.unknown).toBe(0))
  await expect(approve('other')).rejects.toThrow(blocked)
  expect(provider.run).toHaveBeenCalledOnce()
})
