import { phoneFetch } from './socket-ticket.js'
import { ASSISTANT_RULES, DEFAULT_ASSISTANT, type EngineUsage, type HistorySnapshot } from '@pitter/protocol'
import { workflowAgentPort } from '../src/app/workflow-agent-port.js'
import { EngineRouter } from '../src/hosts/engine-router.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { expect, test, vi } from 'vitest'
import { spending } from '../src/app/usage-spend.js'
import { open, create } from './agent-socket.js'

function routing(consent = true) {
  const notices: [string, boolean][] = []
  const watcher = { available: () => ['claude', 'codex'], find: () => undefined }
  const settings = {
    alert80: false,
    handoff: true,
    stopAt50: false,
    routing: { session: 90, weekly: 85, order: ['codex', 'claude'], consent, notify: true },
  } satisfies import('@pitter/protocol').PitterSettings['usage']
  const hosts = { summaries: () => [], capabilities: () => ['agent-session.permission-modes.v1'] }
  const router = new EngineRouter(
    hosts,
    watcher,
    () => settings,
    () => {},
    (line, enabled) => notices.push([line, enabled]),
  )
  const readings = (source: number, target: number): EngineUsage[] => [
    { engine: 'codex', status: 'ok', updatedAt: Date.now(), windows: [{ kind: 'session', usedPercent: source }] },
    { engine: 'claude', status: 'ok', updatedAt: Date.now(), windows: [{ kind: 'weekly', usedPercent: target }] },
  ]
  return { router, settings, notices, watcher, readings }
}

test('first sends honor explicit consent, pins and exhausted destinations', async () => {
  const { router, settings, readings, notices } = routing()
  const { created, calls, watcher } = open(undefined, router)
  const message = { ...create, agent: 'codex' }
  router.set('h', readings(91, 10))
  settings.routing.consent = false
  await expect(created(message)).rejects.toThrow()
  settings.routing.consent = true
  await expect(created({ ...message, pinned: true })).rejects.toThrow()
  expect(calls).not.toHaveBeenCalled()
  const id = await created(message)
  expect(watcher.find('h', id)?.agent).toBe('claude')
  expect(notices).toEqual([['codex → claude · session 91%', true]])
  router.set('h', readings(91, 88))
  await expect(created({ ...message, reqId: 'next' })).rejects.toThrow()
  expect(calls).toHaveBeenCalledTimes(1)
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
  const { start, pair } = await import('./external-fixture.js')
  const t = await start('ok', undefined, { localProviders: [] })
  const origin = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, origin)
  const hosts = await (await t.local('/api/v1/hosts')).json()
  const id = hosts[0].id
  const headers = { cookie, 'content-type': 'application/json' }
  const r = await phoneFetch(origin + '/api/v1/hosts/' + id + '/usage?overview=1', { headers })
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  expect(await r.json()).toMatchObject({ hostId: id, engines: expect.any(Array), spend: expect.any(Array) })
  const routing = { session: 90, weekly: 85, order: ['claude', 'codex'], consent: true, notify: true }
  for (const usage of [{ routing }, { handoff: true }, { stopAt50: false }]) {
    const change = await phoneFetch(origin + '/api/v1/settings', {
      headers,
      method: 'PATCH',
      body: JSON.stringify({ usage }),
    })
    expect(change.status).toBe(400)
  }
  expect(await (await t.local('/api/v1/settings')).json()).not.toHaveProperty('usage.routing')
})

test('a late quota response cannot reopen a full destination after a manual refresh', async () => {
  const { router, readings } = routing()
  const slow = Promise.withResolvers<EngineUsage[]>()
  const old = readings(92, 10)
  const pending = router.read('h', slow.promise)
  await router.read('h', Promise.resolve(readings(92, 96)))
  slow.resolve(old)
  expect(await pending).toMatchObject([{ engine: 'codex' }, { engine: 'claude', windows: [{ usedPercent: 96 }] }])
  expect(() => router.pick('h', 'codex')).toThrow()
})

test('workflow follow-ups check the switched engine before the first status update', async () => {
  const { router, readings, notices, watcher } = routing()
  const { sessions, calls, options } = open()
  const projects = new LocalProjects(options.store, () => {})
  const port = workflowAgentPort(
    { router, localSessions: sessions, localProjects: () => projects },
    { addWork: () => ({ members: [], teams: [] }) },
    watcher,
  )
  router.set('h', readings(91, 10))
  const task = await port.dispatch(DEFAULT_ASSISTANT, { hostId: 'h', worktreeId: 'tree' }, 'start', undefined, 'first')
  expect(sessions.list('h')[0]?.agent).toBe('claude')
  expect(calls.mock.calls[0]?.[0].text).toContain('codex → claude · session 91%')
  await port.dispatch(DEFAULT_ASSISTANT, null, 'continue', task, 'next')
  await vi.waitFor(() => expect(calls).toHaveBeenCalledTimes(2))
  router.set('h', readings(10, 85))
  await expect(port.dispatch(DEFAULT_ASSISTANT, null, 'hold', task, 'hold')).rejects.toThrow(/weekly 85%/)
  expect(calls.mock.calls[1]?.[0].text).toBe('continue')
  expect(notices).toEqual([['codex → claude · session 91%', true]])
})

test('the assistant uses its own folder and keeps the reviewed draft after switching', async () => {
  const { router, readings } = routing()
  router.set('h', readings(92, 15))
  const homes = { open: vi.fn(async () => ({ hostId: 'h', worktreeId: 'bot::assistant' })) }
  const { send, calls, sessions, teams } = open(undefined, router, homes)
  const msg = { v: 1, type: 'agent.assistant', hostId: 'h', reqId: 'assistant', text: 'Review the merge plan' } as const
  await expect(send({ ...msg, permissionMode: 'full-access' })).rejects.toThrow()
  expect(homes.open).not.toHaveBeenCalled()
  await send(msg)
  const session = teams.assistant.session
  if (!session) throw Error('Missing assistant')
  expect(sessions.list('h')[0]).toMatchObject({ agent: 'claude', worktreeId: 'bot::assistant' })
  const first = calls.mock.calls[0]?.[0]
  expect(first?.text).toContain(ASSISTANT_RULES)
  expect(first?.text).toContain('codex → claude · session 92%')
  expect(first?.text).toContain(msg.text)
  expect(first?.model).toBeUndefined()
  expect(sessions.snapshot('h', session.sessionId).items[0]?.text).toBe(msg.text)
  await expect(send({ ...msg, reqId: 'duplicate' })).rejects.toThrow()
  await expect(send({ v: 1, type: 'agent.close', hostId: 'h', sessionId: session.sessionId })).rejects.toThrow()
  expect(calls).toHaveBeenCalledTimes(1)
})
