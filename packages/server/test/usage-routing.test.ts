import { expect, test } from 'vitest'
import type { EngineUsage, HistorySnapshot } from '@pitter/protocol'
import { start as external, pair } from './external-fixture.js'
import { rig } from './settings-rig.js'
import { screen } from './helpers.js'
import { spending } from '../src/app/usage-spend.js'

test('first sends honor explicit consent, approval support, pins and exhausted destinations', async () => {
  const engines: EngineUsage[] = [
    { engine: 'claude', status: 'ok', windows: [{ kind: 'session', usedPercent: 91 }] },
    { engine: 'codex', status: 'ok', updatedAt: Date.now(), windows: [{ kind: 'weekly', usedPercent: 10 }] },
  ]
  const t = await rig({ usage: { get: async () => engines, history: async () => ({ stats: null }) } })
  const { id: hostId } = (await (
    await t.req('/api/v1/hosts', {
      method: 'POST',
      body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const ui = await screen(t.server.url)
  const routing = { session: 90, weekly: 85, order: ['claude', 'codex'], consent: false, notify: true }
  const save = async () =>
    expect(
      (await t.req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ usage: { routing } }) })).status,
    ).toBe(200)
  const usage = async () => expect((await t.req('/api/v1/hosts/' + hostId + '/usage')).status).toBe(200)
  const start = (reqId: string, pinned = false) =>
    ui.send({
      type: 'agent.create',
      reqId,
      hostId,
      worktreeId: 'wt-1',
      agent: 'claude',
      model: 'large',
      permissionMode: 'full-access',
      text: 'private request',
      pinned,
    })
  const rejected = async (id: string) => {
    start(id, id === 'fixed')
    await expect.poll(() => ui.ofType('error').some((e) => e.reqId === id)).toBe(true)
  }
  try {
    await save()
    await usage()
    await rejected('consent')
    routing.consent = true
    routing.notify = false
    await save()
    await rejected('capability')
    Object.assign(t.fake.conns[0]!.state, { capabilities: ['agent-session.permission-modes.v1'] })
    await rejected('fixed')
    expect(t.fake.agentCalls.filter((c) => c.method === 'create')).toHaveLength(0)
    start('switch')
    await expect.poll(() => ui.ofType('agent.created')).toHaveLength(1)
    expect(ui.ofType('workflow.notice')).toContainEqual(
      expect.objectContaining({ text: expect.stringContaining('claude → codex') }),
    )
    expect(t.fake.agentCalls.find((c) => c.method === 'create')?.args[0]).toEqual({
      agent: 'codex',
      permissionMode: 'ask',
      text: expect.stringContaining('claude → codex · session 91%'),
      worktreeId: 'wt-1',
    })
    engines[1]!.windows[0]!.usedPercent = 88
    await usage()
    await rejected('exhausted')
    expect(t.fake.agentCalls.filter((c) => c.method === 'create')).toHaveLength(1)
    expect(t.fake.agentCalls.some((c) => c.method === 'stop')).toBe(false)
    expect(t.logs.join(' ')).not.toContain('private request')
  } finally {
    ui.ws.close()
  }
})

test('costs are allocated only against priced tokens and preserve partial results', () => {
  const tokens = { input: 10, output: 0, read: 0, write: 0, reasoning: 0, total: 10 }
  const totals = { ...tokens, total: 100, cost: 5, sessions: 2, actions: 3, partial: true, inferred: false }
  const report: HistorySnapshot = {
    summary: { ...totals, cacheReuseRate: null, zeroCacheReadTurns: null },
    daily: [{ ...tokens, day: '2026-12-27' }],
    models: [{ ...totals, label: 'm' }],
    projects: [],
    recent: [{ ...tokens, model: 'm', at: 'today', actions: 2, branch: null, project: 'repo', minutes: 1 }],
  }
  const row = spending('claude', report, undefined, '2026-12-27', () => 'CLI · Example')
  expect(row.today).toEqual({ usd: 0.5, partial: true, inferred: true })
  expect(row.month.usd).toBeNull()
  expect(row.recent[0]).toMatchObject({ label: 'CLI · Example', cost: row.today })
  expect(
    spending('claude', { ...report, models: [] }, undefined, '2026-12-28', () => undefined).recent[0]?.cost.usd,
  ).toBeNull()
})

test('a paired phone can read the overview without granting cross-provider consent or enabling tracking', async () => {
  const t = await external()
  const origin = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, origin)
  const { id } = (await (
    await t.local('/api/v1/hosts', {
      method: 'POST',
      body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const headers = { cookie, 'content-type': 'application/json' }
  const r = await fetch(origin + '/api/v1/hosts/' + id + '/usage?overview=1', { headers })
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  expect(await r.json()).toMatchObject({ hostId: id, engines: [], spend: expect.any(Array) })
  const calls = t.fake.agentCalls.filter((c) => c.method === 'usage.history')
  expect(calls).toHaveLength(6)
  for (const call of calls) expect(call.args[0]).toMatchObject({ op: 'read', scope: 'orca' })
  const routing = { session: 90, weekly: 85, order: ['claude', 'codex'], consent: true, notify: true }
  for (const usage of [{ routing }, { handoff: true }, { stopAt50: false }]) {
    const change = await fetch(origin + '/api/v1/settings', {
      headers,
      method: 'PATCH',
      body: JSON.stringify({ usage }),
    })
    expect(change.status).toBe(400)
  }
  expect(await (await t.local('/api/v1/settings')).json()).not.toHaveProperty('usage.routing')
})

test('a late device response cannot reopen a full destination after a manual refresh', async () => {
  const slow = Promise.withResolvers<EngineUsage[]>()
  const started = Promise.withResolvers<void>()
  const readings = (pct: number): EngineUsage[] => [
    { engine: 'claude', status: 'ok', updatedAt: Date.now(), windows: [{ kind: 'session', usedPercent: 92 }] },
    { engine: 'codex', status: 'ok', updatedAt: Date.now(), windows: [{ kind: 'weekly', usedPercent: pct }] },
  ]
  const old = readings(10)
  let delay = false
  const t = await rig({
    usage: {
      get: async (_, opts) => {
        if (opts?.refresh) return readings(96)
        if (!delay) return old
        started.resolve()
        return slow.promise
      },
      history: async () => ({ stats: null }),
    },
  })
  const { id: hostId } = (await (
    await t.req('/api/v1/hosts', {
      method: 'POST',
      body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  Object.assign(t.fake.conns[0]!.state, { capabilities: ['agent-session.permission-modes.v1'] })
  const routing = { session: 90, weekly: 85, order: ['claude', 'codex'], consent: true, notify: true }
  expect(
    (await t.req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ usage: { routing } }) })).status,
  ).toBe(200)
  const path = '/api/v1/hosts/' + hostId + '/usage'
  delay = true
  const pending = t.req(path)
  await started.promise
  expect((await t.req(path + '?refresh=1')).status).toBe(200)
  slow.resolve(old)
  const late = await (await pending).json()
  const ui = await screen(t.server.url)
  try {
    ui.send({
      type: 'agent.create',
      reqId: 'late',
      hostId,
      worktreeId: 'wt-1',
      agent: 'claude',
      permissionMode: 'ask',
      text: 'test',
    })
    await expect.poll(() => ui.ofType('error').length + ui.ofType('agent.created').length).toBe(1)
    expect(t.fake.agentCalls.filter((c) => c.method === 'create')).toHaveLength(0)
    expect(ui.ofType('error')[0]?.reqId).toBe('late')
    expect(late).toMatchObject({ engines: [{ engine: 'claude' }, { engine: 'codex', windows: [{ usedPercent: 96 }] }] })
  } finally {
    ui.ws.close()
  }
})
