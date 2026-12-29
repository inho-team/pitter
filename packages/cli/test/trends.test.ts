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
