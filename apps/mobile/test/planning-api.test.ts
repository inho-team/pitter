import { UNLOCK_HEADER } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { schedule, tickets, workflows } from '../src/connection/planning'
import { usageOverview, RequestFailed } from '../src/connection/api'

const credentials = { origin: 'https://host.test', token: 'test-only', deviceName: 'Phone' }
const response = (data: unknown, status = 200) =>
  vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json(data, { status }))

test('ticket deletion encodes path delimiters and never sends cookies or a body', async () => {
  const fetch = response({ tickets: [] })
  await expect(tickets(fetch, credentials).remove('a/b ?#')).resolves.toEqual({ tickets: [] })
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://host.test/api/v1/tickets/a%2Fb%20%3F%23',
    expect.objectContaining({ method: 'DELETE', credentials: 'omit', headers: { authorization: 'Bearer test-only' } }),
  )
  expect(fetch.mock.calls[0]?.[1]).not.toHaveProperty('body')
})

test('workflow decisions cannot select a different path through the run id', async () => {
  const snapshot = { workflows: [], runs: [] }
  const fetch = response(snapshot)
  const api = workflows(fetch, credentials)
  await expect(api.decide('a/b', 'yes')).resolves.toEqual(snapshot)
  expect(fetch).toHaveBeenCalledWith(
    'https://host.test/api/v1/runs/a%2Fb/decide',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ option: 'yes' }) }),
  )
  await api.setOn('one', false)
  expect(fetch.mock.calls[1]?.[1]?.body).toBe('{"on":false}')
  await api.remove('one')
  expect(fetch.mock.calls[2]?.[1]).not.toHaveProperty('body')
})

test('workflow and schedule responses require complete snapshots', async () => {
  for (const data of [null, {}, { workflows: [] }, { runs: [] }, { items: [] }, { items: [], revision: '1' }]) {
    const fetch = response(data)
    await expect(workflows(fetch, credentials).run('id')).rejects.toBeInstanceOf(RequestFailed)
    await expect(schedule(fetch, credentials).list()).rejects.toBeInstanceOf(RequestFailed)
    await expect(tickets(fetch, credentials).remove('id')).rejects.toBeInstanceOf(RequestFailed)
  }
})

test('schedule edits preserve revision conflicts without swallowing other errors', async () => {
  const edit = { revision: 4, remove: '0a1464a7-dddf-4d9b-8000-fa9ac7d4d260' }
  const fetch = response({ code: 'conflict' }, 409)
  await expect(schedule(fetch, credentials).save(edit)).resolves.toBe('conflict')
  expect(fetch.mock.calls[0]?.[1]?.body).toEqual(JSON.stringify(edit))
  await expect(schedule(response({ code: 'unauthorized' }, 401), credentials).save(edit)).rejects.toBeInstanceOf(
    RequestFailed,
  )
})

test('calendar queries encode the month and reject non-list results', async () => {
  const fetch = response([])
  await expect(schedule(fetch, credentials).events('2026-12&extra')).resolves.toEqual([])
  expect(fetch.mock.calls[0]?.[0]).toBe('https://host.test/api/v1/calendar/events?month=2026-12%26extra')
  await expect(schedule(response({}), credentials).events('2026-12')).rejects.toBeInstanceOf(RequestFailed)
})

test('usage is read-only, encodes the device and rejects a different host', async () => {
  const fetch = response({ hostId: 'a/b', engines: [] })
  await usageOverview(fetch, credentials, 'a/b')
  expect(fetch.mock.calls[0]?.[0]).toBe('https://host.test/api/v1/hosts/a%2Fb/usage?overview=1')
  expect(fetch.mock.calls[0]?.[1]?.method ?? 'GET').toBe('GET')
  expect(fetch.mock.calls[0]?.[1]).not.toHaveProperty('body')
  await expect(usageOverview(fetch, credentials, 'other')).rejects.toBeInstanceOf(RequestFailed)
})

test('delegation starts the original ticket with the current unlock token', async () => {
  const data = { tickets: [{ id: 'a/b', thread: { roomId: 'dm:bot', threadId: 'r' } }] }
  const fetch = response(data)
  await expect(tickets(fetch, credentials).start('a/b', 'temporary')).resolves.toEqual(data)
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://host.test/api/v1/tickets/a%2Fb/start?delegate=1',
    expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ [UNLOCK_HEADER]: 'temporary' }) }),
  )
})
