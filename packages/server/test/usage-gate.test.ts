import type { EngineUsage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { UsageGate } from '../src/workflows/usage-gate.js'

const claude = (weekly: number, session = 0, resetsAt?: number): EngineUsage[] => [
  {
    engine: 'claude',
    status: 'ok',
    windows: [
      { kind: 'weekly', usedPercent: weekly },
      { kind: 'session', usedPercent: session, ...(resetsAt ? { resetsAt } : {}) },
    ],
  },
]

test('passes or stops according to the setting, and does not block on unknown or old usage', () => {
  let now = 1_000
  const s = { alert80: true, handoff: true, stopAt50: false }
  const g = new UsageGate(
    () => s,
    () => now,
  )
  expect(g.allowance('h', 'claude')).toBe('ok')
  g.set('h', claude(50, 100, 5_000))
  expect(g.allowance('h', 'claude')).toBe('full')
  expect(g.allowance('h', 'codex')).toBe('ok')
  expect(g.allowance('other', 'claude')).toBe('ok')
  s.handoff = false
  expect(g.allowance('h', 'claude')).toBe('ok')
  s.stopAt50 = true
  expect(g.allowance('h', 'claude')).toBe('paused')
  s.handoff = true
  now = 5_001 // the 5-hour window was reset
  expect(g.allowance('h', 'claude')).toBe('paused')
  now += 16 * 60_000
  expect(g.allowance('h', 'claude')).toBe('ok')
})

test('provider timestamps cannot be refreshed by rereading cached data', () => {
  const g = new UsageGate(
    () => ({ alert80: true, handoff: true, stopAt50: false }),
    () => 2_000_000,
  )
  g.set(
    'h',
    claude(100).map((e) => ({ ...e, updatedAt: 1 })),
  )
  expect(g.allowance('h', 'claude')).toBe('ok')
})

test('only consented, available and fresh engines can receive one handoff', () => {
  let now = 1_000_000
  const s = {
    alert80: true,
    handoff: true,
    stopAt50: false,
    routing: {
      session: 90,
      weekly: 85,
      order: ['claude', 'codex', 'antigravity'] as EngineUsage['engine'][],
      consent: true,
      notify: true,
    },
  }
  const g = new UsageGate(
    () => s,
    () => now,
  )
  const set = (pct: number) =>
    g.set('h', [
      ...claude(85),
      { engine: 'codex', status: 'ok', updatedAt: now, windows: [{ kind: 'session', usedPercent: pct }] },
      { engine: 'antigravity', status: 'ok', updatedAt: now, windows: [{ kind: 'session', usedPercent: 10 }] },
    ])
  set(40)
  expect(g.route('h', 'claude', ['codex'])).toMatchObject({ agent: 'codex' })
  expect(() => g.route('h', 'claude', [])).toThrow()
  expect(() => g.route('h', 'claude', ['codex'], true)).toThrow()
  set(90)
  expect(() => g.route('h', 'claude', ['codex', 'antigravity'])).toThrow()
  s.routing.consent = false
  set(40)
  expect(() => g.route('h', 'claude', ['codex'])).toThrow()
  now += 16 * 60000
  expect(g.route('h', 'claude', ['codex'])).toBeUndefined()
})

test('forecast needs three distinct samples covering at least half an hour in a single reset window', () => {
  let now = 1_000_000
  const g = new UsageGate(
    () => ({ alert80: true, handoff: true, stopAt50: false }),
    () => now,
  )
  const read = (used: number, reset = 100000000, at = now) =>
    g.set('a', [
      {
        engine: 'claude',
        status: 'ok',
        updatedAt: at,
        windows: [{ kind: 'session', usedPercent: used, resetsAt: reset }],
      },
    ])[0]!.windows[0]!.forecastAt
  expect(read(10)).toBeUndefined()
  now += 15 * 60000
  expect(read(20)).toBeUndefined()
  expect(read(20)).toBeUndefined()
  now += 15 * 60000
  expect(read(30)).toBe(now + 105 * 60000)
  expect(read(30, 100000000, now - 16 * 60000)).toBeUndefined()
  now += 60000
  expect(read(40, 90000000)).toBeUndefined()
  now += 60000
  expect(read(5, 90000000)).toBeUndefined()
})

test('rejects a logged-out, stale or weekly-paused destination and can downshift without provider consent', () => {
  const now = 2_000_000
  const routing = {
    session: 90,
    weekly: 85,
    order: ['claude', 'codex'] as EngineUsage['engine'][],
    consent: true,
    notify: true,
    model: { engine: 'claude' as const, from: 'large', to: 'small' },
  }
  const g = new UsageGate(
    () => ({ alert80: true, handoff: true, stopAt50: true, routing }),
    () => now,
  )
  for (const patch of [
    { status: 'unavailable' as const },
    { status: 'error' as const },
    { updatedAt: 1 },
    { windows: [] },
    { windows: [{ kind: 'weekly' as const, usedPercent: 51 }] },
  ]) {
    g.set('a', [
      ...claude(5, 91),
      { engine: 'codex', status: 'ok', updatedAt: now, windows: [{ kind: 'weekly', usedPercent: 10 }], ...patch },
    ])
    expect(() => g.route('a', 'claude', ['codex'])).toThrow(/Choose/)
  }
  routing.consent = false
  expect(g.route('a', 'claude', ['claude'], false, 'large')).toMatchObject({ agent: 'claude', model: 'small' })
  g.set('a', claude(5, 100))
  expect(() => g.route('a', 'claude', ['claude'], false, 'large')).toThrow()
})

test('discard upstream forecasts when a window has insufficient local samples', () => {
  const g = new UsageGate(
    () => ({ alert80: true, handoff: true, stopAt50: false }),
    () => 2000000,
  )
  for (const updatedAt of [1, 2000000]) {
    const rows = g.set('h', [
      {
        engine: 'codex',
        status: 'ok',
        updatedAt,
        windows: [{ kind: 'weekly', usedPercent: 40, forecastAt: 3000000 }],
      },
    ])
    expect(rows[0]?.windows[0]?.forecastAt).toBeUndefined()
  }
})

test('a newer provider sample wins over cache order without reviving a logged-out engine', async () => {
  const now = 2_000_000
  const g = new UsageGate(
    () => ({ alert80: true, handoff: true, stopAt50: false }),
    () => now,
  )
  const sample = (pct: number, updatedAt: number) => claude(10, pct).map((e) => ({ ...e, updatedAt }))
  const slow = Promise.withResolvers<EngineUsage[]>()
  const refresh = g.read('a', slow.promise)
  await g.read('a', Promise.resolve(sample(5, now - 1)))
  slow.resolve(sample(100, now))
  await refresh
  expect(g.allowance('a', 'claude')).toBe('full')
  await g.read('a', Promise.resolve(sample(5, now - 1)))
  expect(g.allowance('a', 'claude')).toBe('full')
  const late = Promise.withResolvers<EngineUsage[]>()
  const pending = g.read('a', late.promise)
  await g.read('a', Promise.resolve([{ engine: 'claude', status: 'unavailable', windows: [] }]))
  late.resolve(sample(100, now))
  expect(await pending).toEqual([{ engine: 'claude', status: 'unavailable', windows: [] }])
  expect(g.allowance('a', 'claude')).toBe('ok')
})

test('a failed refresh suspends handoff on that device until a successful read', async () => {
  const now = 2_000_000
  const g = new UsageGate(
    () => ({
      alert80: true,
      handoff: true,
      stopAt50: false,
      routing: { session: 90, weekly: 85, order: ['claude', 'codex'], consent: true, notify: true },
    }),
    () => now,
  )
  const rows: EngineUsage[] = [
    ...claude(91),
    { engine: 'codex', status: 'ok', updatedAt: now, windows: [{ kind: 'session', usedPercent: 10 }] },
  ]
  const route = (host: string) => g.route(host, 'claude', ['codex'])?.agent
  for (const host of ['a', 'b']) await g.read(host, Promise.resolve(rows))
  const late = Promise.withResolvers<EngineUsage[]>()
  const pending = g.read('a', late.promise)
  await expect(g.read('a', Promise.reject(new Error('offline')))).rejects.toThrow('offline')
  late.resolve(rows)
  await expect(pending).rejects.toThrow('Could not read usage')
  expect(() => route('a')).toThrow(/Choose/)
  expect(route('b')).toBe('codex')
  const old = Promise.withResolvers<EngineUsage[]>()
  const failure = g.read('a', old.promise)
  await g.read('a', Promise.resolve(rows))
  old.reject(new Error('old'))
  await expect(failure).rejects.toThrow('old')
  expect(route('a')).toBe('codex')
})
