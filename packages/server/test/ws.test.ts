import { ticketUrl } from './socket-ticket.js'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { startTestServer, TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

function connect(url: string, headers: Record<string, string> = {}) {
  return new Promise<{ ws: WebSocket; status: 'open' } | { status: number }>((resolve) => {
    const ws = new WebSocket(url, { headers })
    ws.once('open', () => resolve({ ws, status: 'open' }))
    ws.once('unexpected-response', (_req, res) => resolve({ status: res.statusCode ?? 0 }))
    ws.once('error', () => resolve({ status: -1 }))
  })
}

const wsUrl = (httpUrl: string, token?: string) =>
  `${httpUrl.replace('http', 'ws')}/api/v1/ws${token ? `?token=${token}` : ''}`

test('refuses a WebSocket without the session token', async () => {
  const { server } = await startTestServer()
  close = server.close
  expect(await connect(wsUrl(server.url))).toEqual({ status: 401 })
})

test('refuses a WebSocket from another origin', async () => {
  const { server } = await startTestServer()
  close = server.close
  expect(await connect(await ticketUrl(wsUrl(server.url)), { origin: 'https://example.com' })).toEqual({ status: 403 })
})

test('answers an unknown message type with error', async () => {
  const { server } = await startTestServer()
  close = server.close
  const r = await connect(await ticketUrl(wsUrl(server.url)), { origin: server.url })
  if (r.status !== 'open') throw new Error(`connection failed ${r.status}`)
  const reply = new Promise<unknown>((resolve) =>
    r.ws.on('message', (m) => {
      const msg = JSON.parse(String(m)) as { type: string }
      if (msg.type === 'error') resolve(msg)
    }),
  )
  r.ws.send(JSON.stringify({ v: 1, type: 'terminal.explode' }))
  expect(await reply).toMatchObject({ type: 'error', code: 'bad_request' })
  r.ws.close()
})

// Without a listener for the error, the server process gets an unhandled exception. vitest counts that exception as a failure.
test.each(['ws', 'device-ws', 'browser-ws', 'screen-ws'])(
  'a message that is too large cuts only the %s connection',
  async (path) => {
    const { server } = await startTestServer()
    close = server.close
    const ws = new WebSocket(await ticketUrl(`${server.url.replace('http', 'ws')}/api/v1/${path}`))
    ws.on('error', () => undefined)
    const closed = new Promise<void>((resolve) => ws.once('close', () => resolve()))
    ws.once('open', () => ws.send(Buffer.alloc(2 * 1024 * 1024 + 1)))
    await closed
    const next = await connect(await ticketUrl(wsUrl(server.url)))
    expect(next.status).toBe('open')
    if ('ws' in next) next.ws.close()
  },
)

test('local upgrades require a fresh one-use ticket, never a session token', async () => {
  const { server, auth, logs } = await startTestServer()
  close = server.close
  expect(await connect(wsUrl(server.url, TOKEN))).toEqual({ status: 401 })
  const response = await fetch(server.url + '/api/v1/ws-ticket', { method: 'POST', headers: auth })
  expect(response.headers.get('cache-control')).toBe('no-store')
  const { ticket } = (await response.json()) as { ticket: string }
  const url = wsUrl(server.url) + '?ticket=' + ticket
  const first = await connect(url)
  expect(first.status).toBe('open')
  if ('ws' in first) first.ws.close()
  expect(await connect(url)).toEqual({ status: 401 })
  expect(logs.join(' ')).not.toContain(TOKEN)
})
