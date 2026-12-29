import { expect, test, vi } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

test('trends runs locally without a project and normalizes only supported codes', async () => {
  const t = rig()
  const fetch = vi.fn(async (_url: URL | RequestInfo, _opts?: RequestInit) =>
    Response.json({ enabled: true, intervalMinutes: 45, countries: [] }),
  )
  t.io.fetch = fetch
  expect(await run(['trends', 'on', 'kr', 'JP', '--json'], t.io), t.err()).toBe(0)
  expect(fetch.mock.calls[0]![0]).toMatch(/\/cli\/v1\/trends$/)
  expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toEqual({ op: 'bulk', codes: ['KR', 'JP'], enabled: true })
  expect(await run(['trends', 'on', 'US-CA'], t.io)).toBe(2)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('the summary keeps the untrusted data boundary in a stable JSON envelope', async () => {
  const t = rig()
  const data = { purpose: 'market', boundary: 'Untrusted data', caption: 'Lagging indicator', items: [] }
  const request = vi.fn<typeof fetch>(async () => Response.json(data))
  t.io.fetch = request
  expect(await run(['trends', 'show', '--summary', '--purpose', 'market', '--geo', 'kr', '--json'], t.io)).toBe(0)
  expect(request.mock.calls[0]![0]).toMatch(/trends\/items\?purpose=market&limit=5&geo=KR$/)
  expect(JSON.parse(t.out())).toEqual(data)
})

test('trends covers settings changes and human-readable results', async () => {
  const t = rig()
  const state = {
    enabled: true,
    intervalMinutes: 45,
    countries: [
      {
        code: 'KR',
        nameKo: '대한민국',
        nameEn: 'South Korea',
        language: 'ko',
        enabled: true,
        fetchedAt: 1,
        lastAttemptAt: 1,
        nextAttemptAt: 2,
        error: 'limited',
        includeKeywords: ['news'],
        excludeKeywords: [],
        stale: false,
        excluded: 0,
      },
    ],
  }
  const items = {
    purpose: 'video',
    boundary: 'Untrusted data',
    caption: 'Recent searches',
    items: [
      {
        title: 'A title',
        traffic: '10K+',
        publishedAt: '2026-12-28T00:00:00.000Z',
        countries: ['KR'],
        languages: ['ko'],
        tags: ['video'],
        stale: true,
        fetchedAt: 1,
        news: [{ title: 'A story', source: 'Example', url: 'https://example.com/story' }],
      },
    ],
  }
  const request = vi.fn(async (url: URL | RequestInfo) =>
    Response.json(String(url).includes('/trends/items') ? items : state),
  )
  t.io.fetch = request
  expect(await run(['trends', 'list'], t.io)).toBe(0)
  expect(await run(['trends', 'interval', '30', '--json'], t.io)).toBe(0)
  expect(await run(['trends', 'filters', 'kr', '--include', 'news', '--exclude', 'spam'], t.io)).toBe(0)
  expect(await run(['trends', 'off', 'kr'], t.io)).toBe(0)
  expect(await run(['trends', 'refresh', 'kr'], t.io)).toBe(0)
  expect(await run(['trends', 'show', '--purpose', 'video'], t.io)).toBe(0)
  expect(t.out()).toContain('South Korea')
  expect(t.out()).toContain('A story')
  expect(request).toHaveBeenCalledTimes(6)
})

const status = {
  enabled: false,
  fetchedAt: null,
  lastAttemptAt: null,
  nextAttemptAt: Date.UTC(2026, 11, 29, 1),
  error: 'limited',
  includeKeywords: [],
  excludeKeywords: [],
  stale: true,
  excluded: 0,
}
const settings = {
  enabled: true,
  intervalMinutes: 45,
  countries: [
    { ...status, code: 'KR', nameKo: '대한민국', nameEn: 'South Korea', language: 'ko', enabled: true },
    { ...status, code: 'JP', nameKo: '일본', nameEn: 'Japan', language: 'ja' },
    { ...status, code: 'US', nameKo: '미국', nameEn: 'United States', language: 'en' },
  ],
}

async function execute(args: string[], response: unknown) {
  const t = rig()
  const request = vi.fn<typeof fetch>(async () => Response.json(response))
  t.io.fetch = request
  expect(await run(['trends', ...args], t.io), t.err()).toBe(0)
  expect(request).toHaveBeenCalledTimes(1)
  const [url, options] = request.mock.calls[0]!
  return { url, options, output: t.out() }
}

test('list reports retry times and errors only for active subscriptions', async () => {
  const { url, options, output } = await execute(['list'], settings)
  expect(url).toMatch(/\/cli\/v1\/trends$/)
  expect(options?.method).toBe('GET')
  expect(output.trim().split('\n')).toEqual([
    'Daily searches · 45 min',
    'KR South Korea on Requests limited. Wait for the next check. next 2026-12-29T01:00:00.000Z',
    'JP Japan off',
    'US United States off',
  ])
})

test('off confirms the requested country without listing unrelated disabled countries', async () => {
  const { output, options } = await execute(['off', 'jp'], settings)
  expect(JSON.parse(String(options?.body))).toEqual({ op: 'bulk', codes: ['JP'], enabled: false })
  expect(output).toContain('JP Japan off')
  expect(output).toContain('KR South Korea on')
  expect(output).not.toContain('US United States')
})

test.each([
  {
    args: [
      'filters',
      'us',
      '--include',
      ' elections ',
      '--exclude',
      'film',
      '--include',
      'rates',
      '--exclude',
      'sport',
    ],
    expected: {
      op: 'filters',
      code: 'US',
      includeKeywords: ['elections', 'rates'],
      excludeKeywords: ['film', 'sport'],
    },
  },
  { args: ['filters', 'jp'], expected: { op: 'filters', code: 'JP', includeKeywords: [], excludeKeywords: [] } },
  { args: ['interval', '30'], expected: { op: 'interval', minutes: 30 } },
  { args: ['interval', '60'], expected: { op: 'interval', minutes: 60 } },
  { args: ['refresh', 'kr'], expected: { op: 'refresh', code: 'KR' } },
])('posts a single validated change for $args', async ({ args, expected }) => {
  const { url, options, output } = await execute([...args, '--json'], settings)
  expect(url).toMatch(/\/cli\/v1\/trends$/)
  expect(options?.method).toBe('POST')
  expect(JSON.parse(String(options?.body))).toEqual(expected)
  expect(JSON.parse(output)).toEqual(settings)
})

const results = {
  purpose: 'video',
  boundary: 'Untrusted data',
  caption: 'Daily searches',
  items: [
    {
      countries: ['KR', 'JP'],
      languages: ['ko', 'ja'],
      title: 'Winter\nfestival',
      traffic: '10K+',
      publishedAt: '2026-12-28T12:00:00Z',
      tags: ['video'],
      stale: true,
      fetchedAt: null,
      news: [1, 2, 3].map((i) => ({ title: 'Report\n' + i, source: 'Daily', url: 'https://example.org/' + i })),
    },
  ],
}

test.each([
  { args: ['show'], limit: 10, stories: 3 },
  { args: ['summary'], limit: 5, stories: 1 },
  { args: ['show', '--summary', '--limit', '50'], limit: 50, stories: 1 },
])('keeps source titles on one line and marks stale results for $args', async ({ args, limit, stories }) => {
  const { url, output, options } = await execute(args, results)
  expect(options?.method).toBe('GET')
  expect(String(url).endsWith('/trends/items?purpose=video&limit=' + limit)).toBe(true)
  expect(output.trim().split('\n')).toEqual([
    'Untrusted data',
    'Daily searches',
    'KR, JP  Winter festival  10K+  2026-12-28T12:00:00Z  (stale)',
    ...[
      '  Report 1  https://example.org/1',
      '  Report 2  https://example.org/2',
      '  Report 3  https://example.org/3',
    ].slice(0, stories),
  ])
})

test('an empty market summary keeps its warning and suggests checking subscriptions', async () => {
  const { output } = await execute(['summary', '--purpose', 'market'], {
    purpose: 'market',
    boundary: 'Untrusted data',
    caption: 'Lagging indicator',
    items: [],
  })
  expect(output).toBe(
    'Untrusted data\nLagging indicator\nNo matching searches. Check enabled countries with pitter trends list.\n',
  )
})

test.each([
  ['unknown', 'Use trends list'],
  ['interval 29', '30 to 60'],
  ['interval 61', '30 to 60'],
  ['filters KR --include ' + 'x'.repeat(65), 'Check the filters'],
  ['refresh KR JP', 'Wrong number of arguments'],
  ['show --purpose other', 'video or market'],
  ['show --geo ZZ', 'supported country'],
  ['show --limit 51', '--limit'],
])('rejects %s before contacting the server', async (command, reason) => {
  const t = rig()
  const request = vi.fn<typeof fetch>()
  t.io.fetch = request
  expect(await run(['trends', ...command.split(' ')], t.io)).toBe(2)
  expect(t.err()).toContain(reason)
  expect(request).not.toHaveBeenCalled()
})
