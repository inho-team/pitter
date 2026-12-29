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
        code: 'KR', nameKo: '대한민국', nameEn: 'South Korea', language: 'ko', enabled: true,
        fetchedAt: 1, lastAttemptAt: 1, nextAttemptAt: 2, error: 'limited',
        includeKeywords: ['news'], excludeKeywords: [], stale: false, excluded: 0,
      },
    ],
  }
  const items = {
    purpose: 'video', boundary: 'Untrusted data', caption: 'Recent searches',
    items: [{
      title: 'A title', traffic: '10K+', publishedAt: '2026-12-28T00:00:00.000Z',
      countries: ['KR'], languages: ['ko'], tags: ['video'], stale: true, fetchedAt: 1,
      news: [{ title: 'A story', source: 'Example', url: 'https://example.com/story' }],
    }],
  }
  const request = vi.fn(async (url: URL | RequestInfo, _init?: RequestInit) =>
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

