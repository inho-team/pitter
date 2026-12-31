import { koreanText } from '@pitter/protocol'
import { test, expect, vi, onTestFinished } from 'vitest'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { AgentUsage, blocked, warning } from '../src/hosts/agent-usage.js'
import { startingAs } from '../src/hosts/agent-usage.js'
import { meterAgents } from '../src/app/meter-agents.js'
import { mountAgentUsage } from '../src/app/cli-usage.js'
import { openStore } from '../src/storage/store.js'
import { tempStore } from './temp-store.js'

const bot = { id: 'member', name: 'Writer' },
  project = { id: 'repo', name: 'Guide' }
const budget = { op: 'budget', period: 'day', estimateCents: 20, limitCents: 40, warnCents: 20 } as const

test('concurrent requests reserve before sending, retries and duplicate receipts count once per request', async () => {
  const store = tempStore()
  const notify = vi.fn()
  const ledger = new AgentUsage(store, notify)
  ledger.configure(budget)
  let release!: () => void
  const pending = new Promise<void>((done) => (release = done))
  const send = vi.fn(() => pending)
  const earlier = ledger.run({ bot, project, request: 'first' }, send, true)
  const retry = ledger.run({ bot, project, request: 'retry' }, send, true)
  await expect(ledger.run({ bot, project, request: 'another' }, send)).rejects.toThrow(blocked)
  expect(send).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenCalledExactlyOnceWith(warning)
  release()
  await Promise.all([earlier, retry])
  ledger.finish('first', 'failure')
  ledger.finish('first', 'failure')
  ledger.finish('retry', 'success')
  expect(ledger.report()).toMatchObject({
    attempts: 2,
    estimatedCents: 40,
    nextWouldExceed: true,
    groups: [{ bot: 'Writer', project: 'Guide', failures: 1, unknown: 0 }],
  })
  ledger.configure(null)
  await ledger.run({ bot }, async () => {})
  expect(ledger.report()).toMatchObject({
    attempts: 3,
    estimatedCents: null,
    actualCostCents: null,
    providerTokens: null,
  })
})

test('usage survives offline restart and resets by UTC start date without replica export', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'usage-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  let now = Date.parse('2026-02-28T23:59:59Z')
  const store = openStore(dir)
  store.replica.enable()
  const ledger = new AgentUsage(store, vi.fn(), () => now)
  await expect(
    ledger.run({ bot, project, request: 'private-request' }, async () => {
      throw Error('private-prompt')
    }),
  ).rejects.toThrow('private-prompt')
  ledger.configure({ ...budget, period: 'month', limitCents: 20 })
  expect(store.replica.page(0).items).toEqual([])
  store.close()
  const raw = readFileSync(join(dir, 'pitter.db'))
  expect(raw.includes('private-')).toBe(false)
  const other = openStore(dir)
  try {
    const restarted = new AgentUsage(other, vi.fn(), () => now)
    expect(restarted.report()).toMatchObject({ period: '2026-02', attempts: 1, nextWouldExceed: true })
    await expect(restarted.run({ bot }, async () => {})).rejects.toThrow(blocked)
    now += 1000
    await restarted.run({ bot }, async () => {})
    expect(restarted.report()).toMatchObject({ period: '2026-03', attempts: 1 })
    expect(restarted.report('day', '2026-02-28').groups[0]).toMatchObject({ failures: 1, estimatedCents: 20 })
  } finally {
    other.close()
  }
})

test('local changes need approval, including disabling a limit', async () => {
  const ledger = new AgentUsage(tempStore(), vi.fn())
  const app = new Hono()
  let approved = false
  mountAgentUsage(app, ledger, { wait: async () => (approved ? 'approved' : 'denied') })
  const send = (body: unknown) => app.request('/agent-usage', { method: 'POST', body: JSON.stringify(body) })
  expect((await send(budget)).status).toBe(403)
  expect(ledger.policy()).toBeNull()
  approved = true
  expect((await send(budget)).status).toBe(200)
  approved = false
  expect((await send({ op: 'disable' })).status).toBe(403)
  expect(ledger.policy()).toEqual(budget)
  expect((await send({ op: 'report' })).status).toBe(200)
})
test('local attribution uses the active bot first and the bound channel for later turns', async () => {
  type Args = Parameters<typeof meterAgents>
  const describe = meterAgents(
    { usageProject: () => project } as unknown as Args[0],
    { snapshot: () => ({ members: [bot] }), assistant: { owns: () => false } } as unknown as Args[1],
    {} as Args[2],
    {
      snapshot: () => ({ sessions: [{ hostId: 'h', sessionId: 's', memberId: bot.id, worktreeId: 'tree' }] }),
    } as unknown as Args[3],
  )
  const first = { id: 'first', name: 'First' }
  expect(await startingAs(first, 'tree', async () => describe('h', 's'))).toEqual({ bot: first, project })
  expect(describe('h', 's')).toEqual({ bot, project })
})

test.each(['day', 'month', 'session'])(
  'the %s budget approval translates both thresholds and the estimate',
  async (period) => {
    const app = new Hono()
    let impact = ''
    mountAgentUsage(app, new AgentUsage(tempStore(), vi.fn()), {
      wait: async (request) => {
        impact = koreanText(request.impact ?? '')
        return 'denied'
      },
    })
    const response = await app.request('/agent-usage', { method: 'POST', body: JSON.stringify({ ...budget, period }) })
    expect(response.status).toBe(403)
    expect(impact).toContain(period === 'session' ? '대화별' : period === 'day' ? '하루' : '한 달')
    expect(impact).toContain('20센트에 도달하면 알립니다.')
    expect(impact).toContain('40센트를 넘는 새 요청을 차단합니다.')
    expect(impact).toContain('실제 요금은 다를 수 있습니다.')
  },
)

test('estimated send cost warns at 80 percent, admits exactly the limit and blocks beyond it', async () => {
  const events = vi.fn(),
    notify = vi.fn()
  const ledger = new AgentUsage(tempStore(), notify, () => Date.parse('2027-01-31T01:00:00Z'), events)
  ledger.configure({ op: 'budget', period: 'month', estimateCents: 20, limitCents: 100 })
  const run = () => ledger.run({ bot }, async () => true)
  for (let i = 0; i < 3; i++) await run()
  expect(notify).not.toHaveBeenCalled()
  await run()
  expect(notify).toHaveBeenCalledExactlyOnceWith(warning)
  await run()
  await expect(run()).rejects.toMatchObject({
    data: {
      delivery: 'budget_exceeded',
      used_usd: 1,
      limit_usd: 1,
      budget_reason: 'month',
      resets_at: '2027-02-01T00:00:00.000Z',
    },
  })
  expect(events).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'session.budget_exceeded', used_usd: 1 }))
  expect(ledger.report().attempts).toBe(5)
})

test('session cost persists across midnight and restart without exposing the session identifier', async () => {
  const store = tempStore()
  const ledger = new AgentUsage(store, vi.fn(), () => 0)
  ledger.configure({ op: 'budget', period: 'session', estimateCents: 10, limitCents: 10 })
  await ledger.run({ session: 'private-session' }, async () => true)
  const next = new AgentUsage(store, vi.fn(), () => 90_000_000)
  const error = await next.run({ session: 'private-session' }, async () => true).catch((e) => e)
  expect(error.data).toEqual({ delivery: 'budget_exceeded', used_usd: 0.1, limit_usd: 0.1, budget_reason: 'session' })
  await next.run({ session: 'other' }, async () => true)
})
