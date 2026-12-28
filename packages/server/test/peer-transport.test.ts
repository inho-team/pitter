import { randomUUID } from 'node:crypto'
import { Peers } from '../src/remote/peers.js'
import { tempStore } from './temp-store.js'
import { expect, test, vi, onTestFinished } from 'vitest'
import { phoneFetch, ticketUrl } from './socket-ticket.js'
import { start, pair, connect } from './external-fixture.js'
import type { TicketsSnapshot } from '@pitter/protocol'
const secrets = { seal: async (s: string) => Buffer.from(s), open: async (b: Buffer) => b.toString() }
const send = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

test('two running servers exchange existing and new tickets over an authenticated link', async () => {
  const a = await start('ok', undefined, { secrets }),
    b = await start('ok', undefined, { secrets })
  const status = await a.enable()
  const ext = 'http://127.0.0.1:' + status.port
  const request = fetch
  // Only stand in for the Tailscale HTTPS proxy. Both Pitter listeners and the SQLite stores are real.
  vi.stubGlobal('fetch', (input: string, init: RequestInit) => request(String(input).replace(status.url!, ext), init))
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const tickets = async (t: typeof a) => ((await (await t.local('/api/v1/tickets')).json()) as TicketsSnapshot).tickets
  await a.local('/api/v1/tickets', send({ title: 'already on A' }))
  await b.local('/api/v1/tickets', send({ title: 'on B' }))
  const { invite } = await (await a.local('/api/v1/peers/invite', send({}))).json()
  expect((await b.local('/api/v1/peers/join', send({ ...invite, address: 'http://127.0.0.1' }))).status).toBe(400)
  expect((await b.local('/api/v1/peers/join', send(invite))).status).toBe(200)
  await vi.waitFor(async () => expect((await tickets(a)).map((x) => x.title).sort()).toEqual(['already on A', 'on B']))
  expect(await tickets(b)).toHaveLength(2)
  const { peers } = await (await a.local('/api/v1/peers')).json()
  expect(peers).toHaveLength(1)
  expect(Object.keys(peers[0]).sort()).toEqual(['id', 'last', 'name'])
  const { cookie } = await pair(a, ext)
  const unauth = await request(ext + '/api/v1/peers/exchange', {
    ...send({ id: peers[0].id, cursor: 0, items: [] }),
    headers: { cookie },
  })
  expect(unauth.status).toBe(403)
  // A fully authenticated phone can open its own socket but cannot administer peers.
  const revoke = await phoneFetch(ext + '/api/v1/peers/' + peers[0].id, { method: 'DELETE', headers: { cookie } })
  expect(revoke.status).toBe(404)
  const phoneUrl = await ticketUrl(ext.replace('http:', 'ws:') + '/api/v1/ws', { cookie })
  const desktopUrl = phoneUrl.replace(ext.replace('http:', 'ws:'), a.server.url.replace('http:', 'ws:'))
  expect((await connect(desktopUrl, {})).status).toBe(401)
  const phone = await connect(phoneUrl, {})
  expect(phone.status).toBe('open')
  if (phone.status === 'open') phone.ws.close()
  await b.local('/api/v1/tickets', send({ title: 'new' }))
  await vi.waitFor(async () => expect(await tickets(a)).toHaveLength(3), { timeout: 7500, interval: 200 })
  await a.local('/api/v1/peers/' + peers[0].id, { method: 'DELETE' })
  expect((await (await a.local('/api/v1/peers')).json()).peers).toEqual([])
}, 15000)

test('a revoked caller never sends its offline edits, and an online unlink removes both ends', async () => {
  const a = await start('ok', undefined, { secrets }),
    b = await start('ok', undefined, { secrets })
  const status = await a.enable()
  const ext = 'http://127.0.0.1:' + status.port
  const request = fetch
  let exposed = false
  vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
    if (String(input).startsWith(status.url!) && String(init.body).includes('local after unlink')) exposed = true
    return request(String(input).replace(status.url!, ext), init)
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const connect = async () => {
    const { invite } = await (await a.local('/api/v1/peers/invite', send({}))).json()
    expect((await b.local('/api/v1/peers/join', send(invite))).ok).toBe(true)
    await vi.waitFor(async () => expect((await (await b.local('/api/v1/peers')).json()).peers[0]?.last).toBeTruthy())
    return invite.id
  }
  const id = await connect()
  await b.local('/api/v1/peers/' + id, { method: 'DELETE' })
  expect((await (await a.local('/api/v1/peers')).json()).peers).toEqual([])
  await connect()
  const caller = (await (await a.local('/api/v1/peers')).json()).peers[0].id
  await a.local('/api/v1/peers/' + caller, { method: 'DELETE' })
  await b.local('/api/v1/tickets', send({ title: 'local after unlink' }))
  await vi.waitFor(async () => expect((await (await b.local('/api/v1/peers')).json()).peers[0]?.offline).toBe(true), {
    timeout: 8000,
    interval: 250,
  })
  expect(exposed).toBe(false)
}, 15000)

test('three authorized servers form a direct mesh and continue exchanging data without the intermediary', async () => {
  const a = await start('ok', undefined, { secrets }, 'alpha.tail1.ts.net.')
  const b = await start('ok', undefined, { secrets }, 'bridge.tail1.ts.net.')
  const c = await start('ok', undefined, { secrets }, 'charlie.tail1.ts.net.')
  const all = [a, b, c]
  const proxy = new Map<string, string>()
  for (const peer of all) {
    const status = await peer.enable()
    proxy.set(status.url!, 'http://127.0.0.1:' + status.port)
  }
  const request = fetch
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const origin = new URL(url).origin
    return request(url.replace(origin, proxy.get(origin) ?? origin), init)
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const status = async (peer: typeof a) => (await peer.local('/api/v1/peers')).json()
  const group = async (peer: typeof a, enabled: boolean) =>
    expect((await peer.local('/api/v1/peers/group', send({ enabled }))).ok).toBe(true)
  for (const peer of [a, c]) {
    const { invite } = await (await b.local('/api/v1/peers/invite', send({}))).json()
    expect((await peer.local('/api/v1/peers/join', send(invite))).ok).toBe(true)
  }
  await group(a, true)
  await group(b, true)
  expect((await status(c)).setupUntil).toBeUndefined()
  expect((await status(c)).peers).toHaveLength(1)
  await group(c, true)
  await vi.waitFor(
    async () => {
      for (const peer of all) {
        const s = await status(peer)
        expect(s.peers).toHaveLength(2)
        expect(s.peers.every((p: { last?: number }) => !!p.last)).toBe(true)
        expect(JSON.stringify(s)).not.toMatch(/"code"|"token"|"session"/)
      }
    },
    { timeout: 32000, interval: 300 },
  )
  for (const peer of all) await group(peer, false)
  await b.stop()
  await a.local('/api/v1/tickets', send({ title: 'after bridge shut down' }))
  await vi.waitFor(
    async () => {
      const snapshot = await (await c.local('/api/v1/tickets')).json()
      expect(snapshot.tickets[0]?.title).toBe('after bridge shut down')
    },
    { timeout: 8500, interval: 250 },
  )
}, 48000)

test('claims for a different profile neither activate sync nor consume the current invitation', () => {
  const store = tempStore()
  const server = new Peers(store, secrets)
  const stray = { id: randomUUID(), target: randomUUID(), name: 'other', code: 'ABCDEFGH' }
  expect(() => server.accept(stray)).toThrow('Wrong device')
  expect(store.replica.identity()).toBe('')
  const { invite } = server.invite('https://same-address.tail1.ts.net:47843')
  const valid = { ...stray, target: invite.id, code: invite.code }
  const wrong = invite.code === 'ABCDEFGH' ? 'ABCDEFGJ' : 'ABCDEFGH'
  for (let n = 0; n < 6; n++) expect(() => server.accept({ ...stray, code: wrong })).toThrow('Wrong device')
  expect(() => server.accept({ ...stray, code: invite.code })).toThrow('Wrong device')
  expect(() => server.accept({ ...valid, id: invite.id })).toThrow('Wrong device')
  expect(server.status().peers).toEqual([])
  expect(server.accept(valid).id).toBe(invite.id)
  expect(() => server.accept(valid)).toThrow('Invalid code')
  server.close()
})

test('phone codes require explicit sharing and stop working when sharing is cancelled', async () => {
  const a = await start('ok', undefined, { secrets }, 'alpha.tail1.ts.net.')
  const b = await start('ok', undefined, { secrets }, 'beta.tail1.ts.net.')
  const left = await a.enable(),
    right = await b.enable()
  const request = fetch
  vi.stubGlobal('fetch', (input: string, init: RequestInit) =>
    request(String(input).replace(left.url!, 'http://127.0.0.1:' + left.port), init),
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const { invite } = await (await a.local('/api/v1/peers/invite', send({}))).json()
  expect((await b.local('/api/v1/peers/join', send(invite))).ok).toBe(true)
  const qr = async () => new URL((await (await a.local('/api/v1/remote/code', send({}))).json()).url)
  expect((await qr()).hash).toBe('')
  const share = (enabled: boolean) => b.local('/api/v1/peers/phone', send({ id: invite.id, enabled }))
  expect((await share(true)).ok).toBe(true)
  await vi.waitFor(async () => expect((await qr()).hash).toContain('#group=' + new URL(right.url!).host + '='), {
    timeout: 7500,
    interval: 300,
  })
  const first = (await qr()).hash.split('=').at(-1)
  const register = (code: string | undefined) =>
    phoneFetch('http://127.0.0.1:' + right.port + '/api/v1/pair', send({ code, name: 'test', client: 'app' }))
  expect((await register(first)).status).toBe(200)
  expect((await register(first)).status).toBe(400)
  expect((await share(true)).ok).toBe(true)
  await vi.waitFor(
    async () => {
      const fresh = (await qr()).hash
      expect(fresh).toContain('#group=')
      expect(fresh.split('=').at(-1)).not.toBe(first)
    },
    { timeout: 7500, interval: 300 },
  )
  const code = (await qr()).hash.split('=').at(-1)
  expect((await share(false)).ok).toBe(true)
  const result = await phoneFetch(
    'http://127.0.0.1:' + right.port + '/api/v1/pair',
    send({ code, name: 'test', client: 'app' }),
  )
  expect(result.status).toBe(400)
}, 15000)
