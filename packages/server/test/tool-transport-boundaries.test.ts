import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import { send } from '../src/hosts/mcp-http.js'
import { github } from '../src/hosts/local-plugins-remote.js'

type Lookup = (
  host: string,
  opts: { all: boolean },
  done: (error: Error | null, value: unknown, family?: number) => void,
) => void
type Options = { lookup: Lookup; headers?: Record<string, string>; method?: string }
const network = vi.hoisted(() => ({
  dns: vi.fn(),
  request: vi.fn<(url: URL, options: Options, done: (response: Readable) => void) => unknown>(),
  get: vi.fn<(url: string, options: Options, done: (response: Readable) => void) => unknown>(),
}))
vi.mock('node:dns/promises', () => ({ default: { lookup: network.dns }, lookup: network.dns }))
vi.mock('node:https', () => ({ default: { get: network.get }, request: network.request }))
vi.mock('node:http', () => ({ request: network.request }))
afterEach(() => {
  vi.resetAllMocks()
})
function response(statusCode: number, chunks: string[], headers: Record<string, string> = {}) {
  return Object.assign(Readable.from(chunks.map((c) => Buffer.from(c))), { statusCode, headers })
}
function serve(status: number, chunks: string[], headers?: Record<string, string>) {
  const res = response(status, chunks, headers)
  const end = vi.fn(() => queueMicrotask(() => network.request.mock.calls.at(-1)![2](res)))
  network.request.mockReturnValueOnce(Object.assign(new EventEmitter(), { end }))
  return { end, res }
}
const target = 'https://tools.example.test/mcp'
test('uses the matching RPC response in a fragmented event stream, preserving session state', async () => {
  const { end, res } = serve(
    200,
    [': ping\r\n\r\ndata: {"id": 5}\r\n\r\nda', 'ta: {"id": 6,\r\ndata: "result": {}}\r\n\r\n'],
    { 'content-type': 'text/event-stream; charset=utf-8', 'mcp-session-id': 'sample' },
  )
  const body = JSON.stringify({ id: 6 })
  await expect(send(target, { body, rpcId: 6, signal: new AbortController().signal })).resolves.toEqual({
    status: 200,
    session: 'sample',
    data: { id: 6, result: {} },
  })
  expect(end).toHaveBeenCalledWith(body)
  expect(res.destroyed).toBe(true)
  expect(network.request.mock.calls[0]?.[1].method).toBe('POST')
})
test('handles empty or denied replies and closes incomplete or oversized streams', async () => {
  serve(201, ['{"ok":true}'])
  expect(await send(target)).toMatchObject({ status: 201, data: { ok: true } })
  serve(200, [])
  expect(await send(target)).toMatchObject({ data: null })
  serve(403, ['private'])
  expect(await send(target)).toMatchObject({ status: 403, data: null })
  for (const data of ['data: {"id": 1}\n\n', 'a'.repeat(4_194_305)]) {
    const { res } = serve(200, [data], { 'content-type': 'text/event-stream' })
    await expect(send(target, { rpcId: 2 })).rejects.toThrow()
    expect(res.destroyed).toBe(true)
  }
})
test('allows only explicitly approved local tools and rejects mixed public/private DNS answers', async () => {
  for (const address of [
    'http://localhost:8000',
    'http://tools.example.test',
    'https://127.0.0.1',
    'https://192.0.2.10',
    'https://me@example.test',
    'https://example.test/#fragment',
  ])
    await expect(send(address)).rejects.toThrow()
  expect(network.request).not.toHaveBeenCalled()
  serve(200, [])
  await send('http://localhost:8000', { allowLoopback: true })
  expect(network.request.mock.calls[0]?.[0].hostname).toBe('127.0.0.1')
  const lookup = network.request.mock.calls[0]![1].lookup
  const resolve = (all: boolean) =>
    new Promise((resolve, reject) =>
      lookup('example.test', { all }, (err, value) => (err ? reject(err) : resolve(value))),
    )
  const publicRecord = { family: 4, address: '1.1.1.1' }
  network.dns.mockResolvedValueOnce([publicRecord, { family: 4, address: '127.0.0.1' }])
  await expect(resolve(true)).rejects.toThrow()
  network.dns.mockResolvedValue([publicRecord])
  expect(await resolve(true)).toEqual([publicRecord])
  expect(await resolve(false)).toBe(publicRecord.address)
  network.dns.mockRejectedValueOnce(Error('missing'))
  await expect(resolve(false)).rejects.toThrow('missing')
})

test('pins public plugin downloads to the checked address, bounds file size, and distinguishes a missing manifest', async () => {
  const record = { address: '1.1.1.1', family: 4 }
  network.dns.mockResolvedValue([record])
  const reply = (status: number, body: string[]) =>
    network.get.mockImplementationOnce((_url, _opts, done) => {
      const res = response(status, body)
      queueMicrotask(() => done(res))
      return new EventEmitter()
    })
  const url = 'https://api.github.com/repos/example/demo/commits/main'
  reply(200, ['ab', 'cd'])
  expect(await github.get(url, 4)).toEqual(Buffer.from('abcd'))
  const options = network.get.mock.calls[0]![1]
  expect(options.headers?.Accept).toBe('application/vnd.github.sha')
  const done = vi.fn()
  options.lookup('api.github.com', { all: false }, done)
  expect(done).toHaveBeenCalledWith(null, record.address, record.family)
  options.lookup('api.github.com', { all: true }, done)
  expect(done).toHaveBeenCalledWith(null, [record])
  reply(404, [])
  expect(await github.get(url, 4)).toBeNull()
  reply(500, [])
  await expect(github.get(url, 4)).rejects.toThrow()
  reply(200, ['abcde'])
  await expect(github.get(url, 4)).rejects.toThrow()
  network.dns.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }])
  await expect(github.get(url, 4)).rejects.toThrow()
  expect(network.get).toHaveBeenCalledTimes(4)
})
