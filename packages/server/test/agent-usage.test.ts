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
import { fakeOrca } from './fake-orca.js'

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
test('the adapter attributes first messages and observations without recording text, file data or double counting', async () => {
  const store = tempStore()
  const ledger = new AgentUsage(store, vi.fn())
  const { deps } = fakeOrca()
  const conn = {} as Parameters<typeof deps.sendToAgent>[0]
  deps.createAgentSession = async () => ({ sessionId: 's', fence: 1 })
  deps.sendToAgent = async () => ({ sessionId: 's', delivery: 'queued' })
  deps.waitForAgent = async () => ({ status: 'done', outcome: 'failure', shared: false })
  type Args = Parameters<typeof meterAgents>
  meterAgents(
    ledger,
    deps,
    { usageHost: () => 'h', usageProject: () => project } as unknown as Args[2],
    { snapshot: () => ({ members: [bot] }), assistant: { owns: () => false } } as unknown as Args[3],
    {} as Args[4],
    {
      snapshot: () => ({ sessions: [{ hostId: 'h', sessionId: 's', memberId: bot.id, worktreeId: 'tree' }] }),
    } as unknown as Args[5],
  )
  await startingAs(bot, 'tree', () =>
    deps.createAgentSession(conn, { worktreeId: 'tree', agent: 'codex', text: 'private content' }),
  )
  for (let i = 0; i < 2; i++) {
    await deps.sendToAgent(conn, { requestId: 'req', id: 's', text: 'private data' })
    await deps.waitForAgent(conn, { requestId: 'req', timeoutMs: 10 })
  }
  expect(ledger.report().groups).toMatchObject([
    { bot: bot.name, project: project.name, attempts: 2, failures: 1, unknown: 1 },
  ])
  expect(ledger.report().groups[0]?.inputBytes).toBe(Buffer.byteLength('private contentprivate data'))
  expect(JSON.stringify(ledger.report())).not.toContain('private')
})

test.each(['day', 'month'])('the %s budget approval translates both thresholds and the estimate', async (period) => {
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
  expect(impact).toContain(period === 'day' ? '하루' : '한 달')
  expect(impact).toContain('20센트에 도달하면 알립니다.')
  expect(impact).toContain('40센트를 넘는 새 요청을 차단합니다.')
  expect(impact).toContain('실제 요금은 다를 수 있습니다.')
})
