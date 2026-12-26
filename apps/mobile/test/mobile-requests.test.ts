import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RequestFailed, type Fetch } from '../src/connection/api'
import { pagePick } from '../src/connection/page-pick'
import { tickets, workflows, schedule } from '../src/connection/planning'

const c = { origin: 'https://unit.invalid', token: 'phone', deviceName: 'Test' }
const request = vi.fn<Fetch>()
const picker = pagePick(request, c)
const at = { x: 0.25, y: 0.75 }
const step = { from: 'node:4', to: 'parent' } as const
const note = { hostId: 'h', sessionId: 's', text: 'Make this larger', images: ['YWJj'] }
beforeEach(() => {
  vi.useFakeTimers()
  request.mockReset()
})
afterEach(() => vi.useRealTimers())
function expectJSON(path: string, body: unknown, method = 'POST') {
  expect(request).toHaveBeenLastCalledWith(
    c.origin + '/api/v1/' + path,
    expect.objectContaining({
      method,
      credentials: 'omit',
      headers: { authorization: 'Bearer phone', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}
test('a missed tap and missing parent are both empty selections with page-scoped requests', async () => {
  request.mockImplementation(async () => Response.json({ element: null }))
  expect(await picker.at('a/b #', at)).toBeUndefined()
  expectJSON('browser/pages/a%2Fb%20%23/pick/at', at)
  expect(await picker.step('a/b #', step)).toBeUndefined()
  expectJSON('browser/pages/a%2Fb%20%23/pick/step', step)
})
test('picking and stepping return only the element and preserve the server reference', async () => {
  const element = { ref: 'node:4', selector: 'main', url: 'https://site.invalid', html: '<main>', styles: {} }
  request.mockResolvedValueOnce(Response.json({ element, other: 1 }))
  expect(await picker.at('p', at)).toEqual(element)
  const parent = { ...element, ref: 'node:5', selector: 'body' }
  request.mockResolvedValueOnce(Response.json({ element: parent }))
  expect(await picker.step('p', step)).toEqual(parent)
})
test('sending a selected element uses the chat destination in the body and ignores the success payload', async () => {
  request.mockResolvedValueOnce(Response.json({ ok: true }))
  expect(await picker.send(note)).toBeUndefined()
  expectJSON('browser/send', note)
})
test('a refusal is not an empty selection and a failed send is never retried automatically', async () => {
  request.mockResolvedValueOnce(Response.json({ code: 'not_found', message: 'Gone' }, { status: 404 }))
  await expect(picker.at('p', at)).rejects.toMatchObject({ reason: 'refused', code: 'not_found', detail: 'Gone' })
  request.mockRejectedValueOnce(new Error('offline'))
  await expect(picker.send(note)).rejects.toBeInstanceOf(RequestFailed)
  await vi.advanceTimersByTimeAsync(60000)
  expect(request).toHaveBeenCalledTimes(2)
})

test('ticket creation and editing preserve optional fields and explicit unassignment', async () => {
  const api = tickets(request, c)
  const snapshot = { tickets: [{ id: 'a/b?', title: 'Check' }] }
  request.mockImplementation(async () => Response.json(snapshot))
  const input = { title: 'Check', body: 'Details', assigneeId: 'member' }
  expect(await api.create(input)).toEqual(snapshot)
  expectJSON('tickets', input)
  const patch = { assigneeId: null, order: 0 }
  expect(await api.patch('a/b?', patch)).toEqual(snapshot)
  expectJSON('tickets/a%2Fb%3F', patch, 'PATCH')
})
test('a successful HTTP response without a ticket list is refused on write', async () => {
  request.mockResolvedValueOnce(Response.json({ tickets: {} }))
  await expect(tickets(request, c).create({ title: 'Check' })).rejects.toMatchObject({ reason: 'refused' })
})
const flow = { name: 'Release', edges: [], nodes: [] }
test('workflow edits carry the original version in the URL and distinguish a revision conflict', async () => {
  const api = workflows(request, c)
  request.mockResolvedValueOnce(Response.json({ code: 'conflict' }, { status: 409 }))
  expect(await api.save('a/b?#', flow, 71)).toBe('conflict')
  expectJSON('workflows/a%2Fb%3F%23?base=71', flow, 'PUT')
  request.mockResolvedValueOnce(Response.json({ code: 'locked' }, { status: 409 }))
  await expect(api.save('a', flow, 71)).rejects.toMatchObject({ reason: 'refused', code: 'locked', status: 409 })
})
test('cancel operates on a run and removal operates on its workflow', async () => {
  const api = workflows(request, c)
  const snapshot = { workflows: [], runs: [] }
  request.mockImplementation(async () => Response.json(snapshot))
  expect(await api.cancel('r/s')).toEqual(snapshot)
  expectJSON('runs/r%2Fs/cancel', {})
  expect(await api.remove('w/s')).toEqual(snapshot)
  expect(request).toHaveBeenLastCalledWith(
    c.origin + '/api/v1/workflows/w%2Fs',
    expect.objectContaining({ method: 'DELETE' }),
  )
})
test.each(['calendar', 'pick'] as const)('%s requests abort at 30 seconds, not the default 10', async (kind) => {
  request.mockImplementationOnce(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('aborted')))
      }),
  )
  const reading = kind === 'calendar' ? schedule(request, c).events('2026-12') : picker.step('p', step)
  const failure = expect(reading).rejects.toMatchObject({ reason: 'unreachable' })
  const signal = request.mock.calls[0]![1]!.signal!
  await vi.advanceTimersByTimeAsync(29999)
  expect(signal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(signal.aborted).toBe(true)
  await failure
})
test('completed calendar requests release the timeout without aborting the response later', async () => {
  request.mockResolvedValueOnce(Response.json([]))
  await schedule(request, c).events('2026-12')
  const signal = request.mock.calls[0]![1]!.signal!
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(30000)
  expect(signal.aborted).toBe(false)
})
