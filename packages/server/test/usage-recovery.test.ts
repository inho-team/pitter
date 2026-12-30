import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { startUsageWorker } from '../src/agents/usage-worker.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { QuotaReached, recordQuota } from '../src/hosts/local-quota.js'
import { create, open } from './agent-socket.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})
const reading = (usedPercent: number) => [{ kind: 'session' as const, usedPercent, resetsAt: Date.now() + 1000 }]
async function limited(turn: ProviderTurn) {
  turn.quota?.(reading(100))
  throw new QuotaReached()
}
async function setup(enabled = true, run: (turn: ProviderTurn) => Promise<void> = limited, agent = 'claude') {
  const t = open(run)
  const policy = { enabled: vi.fn(() => enabled), lang: () => 'en' as const, check: vi.fn(), notify: vi.fn() }
  const close = t.sessions.recovery.start(policy)
  const sessionId = await t.created({ ...create, agent })
  const snapshot = () => t.sessions.snapshot('h', sessionId)
  const idle = () => vi.waitFor(() => expect(snapshot().working).toBe(false))
  const tick = () => t.sessions.recovery.tick()
  const reset = () => {
    vi.setSystemTime(Date.now() + 1100)
    recordQuota(t.options.store, agent, reading(2))
  }
  return { ...t, policy, snapshot, idle, tick, reset, close, sessionId }
}

test('only one continuation survives concurrent checks, restart and a second limit', async () => {
  const t = await setup()
  await t.idle()
  expect(t.snapshot().items.at(-1)).toMatchObject({ reason: 'usage_limit', recovery: 'pending' })
  await t.tick()
  vi.setSystemTime(Date.now() + 1100)
  await t.tick()
  expect(t.calls).toHaveBeenCalledTimes(1)
  t.reset()
  t.close()
  t.sessions.dispose()
  const sessions = new LocalSessions(t.options)
  sessions.recovery.start(t.policy)
  try {
    await Promise.all([sessions.recovery.tick(), sessions.recovery.tick()])
    await vi.waitFor(() => expect(sessions.snapshot('h', t.sessionId).working).toBe(false))
    expect(t.calls.mock.calls[1]?.[0].text).toBe('Continue.')
    expect(
      sessions
        .snapshot('h', t.sessionId)
        .items.filter((i) => i.kind === 'turn')
        .map((i) => i.recovery),
    ).toEqual(['sent', 'unavailable'])
    t.reset()
    await sessions.recovery.tick()
    expect(t.calls).toHaveBeenCalledTimes(2)
  } finally {
    sessions.dispose()
  }
})

test('manual retry requires a matching attached viewer and a reset, even with auto resume off', async () => {
  const t = await setup(false)
  await t.idle()
  const a = {
    v: 1,
    type: 'agent.retryLimit',
    hostId: 'h',
    sessionId: t.sessionId,
    itemId: t.snapshot().items.at(-1)!.id,
    reqId: 'retry',
  } as const
  await expect(t.send(a)).rejects.toThrow()
  await t.send({ ...a, type: 'agent.attach' })
  await expect(t.send(a)).rejects.toThrow('reset')
  t.reset()
  t.policy.enabled.mockReturnValue(true)
  await t.tick()
  expect(t.calls).toHaveBeenCalledTimes(1)
  await t.send(a)
  await t.idle()
  await expect(t.send(a)).rejects.toThrow()
  expect(t.calls).toHaveBeenCalledTimes(2)
})

test.each(['stop', 'disable', 'revoke', 'model', 'closed', 'opt-out during check', 'policy guard'])(
  'never resumes after %s',
  async (reason) => {
    const t = await setup()
    await t.idle()
    t.reset()
    const target = { v: 1, hostId: 'h', sessionId: t.sessionId, reqId: 'action' } as const
    if (reason === 'stop') t.sessions.stop({ ...target, type: 'agent.stop' })
    if (reason === 'closed') t.sessions.close({ ...target, type: 'agent.close' })
    if (reason === 'model')
      await t.sessions.setOption({ ...target, type: 'agent.setOption', key: 'model', value: 'next' })
    if (reason === 'disable') t.policy.enabled.mockReturnValue(false)
    if (reason === 'revoke') t.options.store.setSetting('usage.autoResumeRevokedAt', Date.now())
    if (reason === 'policy guard')
      t.policy.check.mockImplementation(() => {
        throw new Error('blocked')
      })
    if (reason === 'opt-out during check')
      t.options.providers[0]!.available = async () => {
        t.policy.enabled.mockReturnValue(false)
        return true
      }
    await t.tick()
    t.policy.enabled.mockReturnValue(true)
    await t.tick()
    expect(t.calls).toHaveBeenCalledTimes(1)
  },
)

test('a quota error racing with a user stop is never retried', async () => {
  const t = await setup(true, async (turn) => {
    await new Promise<void>((resolve) => turn.signal.addEventListener('abort', () => resolve()))
    await limited(turn)
  })
  await vi.waitFor(() => expect(t.calls).toHaveBeenCalled())
  t.sessions.stop({ v: 1, type: 'agent.stop', hostId: 'h', sessionId: t.sessionId })
  await t.idle()
  t.reset()
  await t.tick()
  expect(t.calls).toHaveBeenCalledTimes(1)
})

test('a denied approval cannot be retried as a continuation', async () => {
  const t = await setup(true, async (turn) => {
    await turn.approve({
      kind: 'approval',
      revision: 1,
      id: 'write',
      approval: { state: 'pending', title: 'Write', options: [{ id: 'no', label: 'Deny', intent: 'reject_once' }] },
    })
    await limited(turn)
  })
  await vi.waitFor(() => expect(t.snapshot().items.at(-1)?.approval).toBeDefined())
  const item = t.snapshot().items.at(-1)!
  t.sessions.approve({
    v: 1,
    type: 'agent.approve',
    hostId: 'h',
    sessionId: t.sessionId,
    optionId: 'no',
    itemId: item.id,
    revision: item.revision,
  })
  await t.idle()
  t.reset()
  await t.tick()
  expect(t.calls).toHaveBeenCalledTimes(1)
})
test('unconfirmed outcomes and text-only quota signals cannot trigger a request', async () => {
  for (const t of [
    await setup(true, async (turn) => {
      turn.quota?.(reading(100))
      throw new Error('usage limit')
    }),
    await setup(true, limited, 'antigravity'),
  ]) {
    await t.idle()
    t.reset()
    await t.tick()
    expect(t.calls).toHaveBeenCalledTimes(1)
  }
})

test('a user prompt takes precedence while the continuation waits for the provider', async () => {
  const t = await setup()
  await t.idle()
  t.reset()
  const pending = t.tick()
  const explicit = t.sessions.send({
    v: 1,
    type: 'agent.send',
    hostId: 'h',
    sessionId: t.sessionId,
    text: 'new prompt',
  })
  await Promise.all([pending, explicit])
  await t.idle()
  expect(t.calls.mock.calls.map(([turn]) => turn.text)).toEqual(['start', 'new prompt'])
})

test.each([true, false])('the local worker requires a connected device (%s)', async (connected) => {
  const t = open(limited)
  const notice = vi.fn()
  const stop = startUsageWorker({
    store: t.options.store,
    hosts: { localProjects: () => connected },
    agents: t.agents,
    watcher: t.watcher,
    enabled: () => true,
    lang: () => 'ko',
    notice,
    log: vi.fn(),
  })
  try {
    const id = await t.created()
    await vi.waitFor(() => expect(t.sessions.snapshot('h', id).working).toBe(false))
    vi.setSystemTime(Date.now() + 1100)
    recordQuota(t.options.store, 'claude', reading(2))
    await t.sessions.recovery.tick()
    expect(t.calls).toHaveBeenCalledTimes(connected ? 2 : 1)
    if (connected) expect(t.calls.mock.calls[1]?.[0].text).toBe('계속 진행하세요.')
    expect(notice).toHaveBeenCalledTimes(1)
  } finally {
    stop()
  }
})
