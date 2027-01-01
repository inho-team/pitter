import { phoneFetch } from './socket-ticket.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RemoteStatus } from '@pitter/protocol'
import { fakeDaemon, session } from './fake-daemon.js'
import { onTestFinished, vi, expect } from 'vitest'
import WebSocket from 'ws'
import { startPitterServer } from '../src/index.js'
import { TOKEN } from './helpers.js'

export const pushed: string[] = []
export async function start(
  tailscale: 'ok' | 'missing' = 'ok',
  webRoot?: string,
  more: Partial<Parameters<typeof startPitterServer>[0]> = {},
  dnsName = 'mac.tail1.ts.net.',
) {
  const runs: string[][] = []
  const server = await startPitterServer({
    dataDir: mkdtempSync(join(tmpdir(), 'krill-ext-')),
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    ...(webRoot ? { webRoot } : {}),
    localProviders: [],
    pushFetch: (async (url: string) => {
      pushed.push(url)
      return new Response(null, { status: 201 })
    }) as unknown as typeof fetch,
    log: () => {},
    ...more,
    tailscale:
      tailscale === 'missing'
        ? null
        : async (args) => {
            runs.push(args)
            return args[0] === 'status' ? JSON.stringify({ Self: { DNSName: dnsName } }) : ''
          },
  })
  /** Turns it off during a test. Called several times, it turns off only once. */
  let stopped: Promise<void> | undefined
  const stop = () => (stopped ??= server.close())
  onTestFinished(stop)
  const local = (path: string, init: RequestInit = {}) =>
    fetch(`${server.url}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...init.headers },
    })
  const enable = async () => {
    const r = await local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
    return (await r.json()) as RemoteStatus
  }
  return { server, stop, runs, local, enable }
}

export async function pair(t: Awaited<ReturnType<typeof start>>, ext: string, headers: Record<string, string> = {}) {
  const { code } = (await (await t.local('/api/v1/remote/code', { method: 'POST' })).json()) as { code: string }
  const r = await phoneFetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ code, name: 'iPhone' }),
  })
  return { r, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0]! }
}

export async function setPhoneRestriction(t: Awaited<ReturnType<typeof start>>, restricted: boolean) {
  const [{ id }] = (await (await t.local('/api/v1/devices')).json()) as [{ id: string }]
  const path = '/api/v1/admin-lock/devices/' + id + '/restriction'
  expect((await t.local(path, { method: 'PUT', body: JSON.stringify({ restricted }) })).status).toBe(200)
  return path
}

export function connect(url: string, headers: Record<string, string>) {
  return new Promise<{ ws: WebSocket; status: 'open' } | { status: number }>((resolve) => {
    const ws = new WebSocket(url, { headers })
    ws.once('open', () => resolve({ ws, status: 'open' }))
    ws.once('unexpected-response', (_q, res) => resolve({ status: res.statusCode ?? 0 }))
    ws.once('error', () => resolve({ status: -1 }))
  })
}

export async function terminalDevice(url: string) {
  const daemon = await fakeDaemon()
  onTestFinished(() => daemon.stop())
  daemon.state.sessions = [session('term-1', { cols: 120, rows: 40 })]
  const headers = { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' }
  const res = await fetch(url + '/api/v1/hosts/daemon', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'mini', code: daemon.codeText() }),
  })
  expect(res.status).toBe(200)
  const { id } = (await res.json()) as { id: string }
  await vi.waitFor(async () =>
    expect(await (await fetch(url + '/api/v1/hosts', { headers })).json()).toContainEqual(
      expect.objectContaining({ id, state: 'connected' }),
    ),
  )
  return { id, daemon }
}

export async function unlockPhone(
  t: Awaited<ReturnType<typeof start>>,
  raw: (path: string, init: RequestInit) => Promise<Response>,
  pin: string,
) {
  const body = JSON.stringify({ pin })
  await t.local('/api/v1/admin-lock/pin', { method: 'PUT', body })
  const result = await raw('/unlock/pin', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  expect(result.status).toBe(200)
  return ((await result.json()) as import('@pitter/protocol').Unlocked).token
}
