import { phoneFetch, ticketUrl, proof, signer } from './socket-ticket.js'
import type { AppPaired, DeviceSummary } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { connect, pair, start } from './external-fixture.js'
import { TOKEN } from './helpers.js'

type Started = Awaited<ReturnType<typeof start>>

async function code(t: Started): Promise<string> {
  const r = await t.local('/api/v1/remote/code', { method: 'POST' })
  return ((await r.json()) as { code: string }).code
}

async function claimApp(t: Started, ext: string, headers: Record<string, string> = {}) {
  return phoneFetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ code: await code(t), name: 'my phone', client: 'app' }),
  })
}

async function opened(log?: (line: string) => void) {
  const t = await start('ok', undefined, log ? { log } : {})
  const { port } = await t.enable()
  return { t, ext: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}/api/v1/ws` }
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

test('app claim returns the token in the body without a cookie', async () => {
  const lines: string[] = []
  const { t, ext } = await opened((l) => lines.push(l))
  const r = await claimApp(t, ext)
  expect(r.status).toBe(200)
  expect(r.headers.get('set-cookie')).toBeNull()
  expect(r.headers.get('cache-control')).toBe('no-store')
  const { token, ...who } = (await r.json()) as AppPaired
  expect(who).toEqual({ kind: 'device', deviceName: 'my phone', keepPhoneSize: false, restoreMinutes: 5, appApi: 1 })
  expect(token.length).toBeGreaterThan(40)
  expect(lines.some((l) => l.includes('device registered (app)'))).toBe(true)
  expect(lines.join('\n')).not.toContain(token)
})

test('pairing rejects 4097 bytes without spending the code and accepts 4096 bytes', async () => {
  const { t, ext } = await opened()
  const json = JSON.stringify({ code: await code(t), name: '폰' })
  const body = json + ' '.repeat(4096 - Buffer.byteLength(json))
  const pairWith = (body: string) => phoneFetch(`${ext}/api/v1/pair`, { method: 'POST', body })
  expect((await pairWith(body + ' ')).status).toBe(413)
  expect((await pairWith(body)).status).toBe(200)
})

test('pairing failures follow the verified phone key, not the tunnel or device name', async () => {
  const { t, ext } = await opened()
  const url = ext + '/api/v1/pair'
  const first = signer()
  const second = signer()
  const claim = (sign: typeof first, code: string, name: string) =>
    phoneFetch(url, { method: 'POST', headers: { dpop: sign(url) }, body: JSON.stringify({ code, name }) })
  const valid = await code(t)
  const wrong = valid === 'AAAAAAAA' ? 'BBBBBBBB' : 'AAAAAAAA'
  for (let i = 0; i < 5; i++) expect((await claim(first, wrong, 'phone')).status).toBe(400)
  expect((await claim(first, valid, 'renamed')).status).toBe(400)
  expect((await claim(second, valid, 'phone')).status).toBe(200)
})

test('web claim never puts the token in the body', async () => {
  const { t, ext } = await opened()
  const { r, cookie } = await pair(t, ext)
  expect(cookie).toMatch(/^pitter_device=/)
  expect(await r.json()).not.toHaveProperty('token')
})

test('app claim from a web page is refused and keeps the code usable', async () => {
  const { t, ext } = await opened()
  const once = await code(t)
  const claim = (headers: Record<string, string>) =>
    phoneFetch(`${ext}/api/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ code: once, name: 'phone', client: 'app' }),
    })
  expect((await claim({ origin: ext })).status).toBe(403)
  expect((await claim({ origin: 'https://evil.example' })).status).toBe(403)
  expect((await claim({})).status).toBe(200)
})

test('bearer opens http and exchanges for WS tickets, and a wrong bearer does not fall back to the cookie', async () => {
  const { t, ext, ws } = await opened()
  const { cookie } = await pair(t, ext)
  const { token } = (await (await claimApp(t, ext)).json()) as AppPaired
  expect(
    (await fetch(`${ext}/api/v1/hosts`, { headers: { ...bearer(token), dpop: proof(ext + '/api/v1/hosts', 'GET') } }))
      .status,
  ).toBe(200)
  for (const authorization of ['Bearer wrong', 'Bearer ', 'Basic abc', token])
    expect((await phoneFetch(`${ext}/api/v1/hosts`, { headers: { authorization, cookie } })).status).toBe(401)
  expect((await phoneFetch(`${ext}/api/v1/hosts`, { headers: { cookie } })).status).toBe(200)

  // Both platforms send the address they connect to as the origin. A connection without an origin is accepted too.
  for (const headers of [bearer(token), { ...bearer(token), origin: ext }]) {
    expect((await connect(ws, headers)).status).toBe(401)
    const ok = await connect(await ticketUrl(ws, bearer(token)), 'origin' in headers ? { origin: ext } : {})
    expect(ok.status).toBe('open')
    if (ok.status === 'open') ok.ws.close()
  }
  expect(await connect(ws, { ...bearer('wrong'), cookie })).toEqual({ status: 401 })
  expect(await connect(await ticketUrl(ws, bearer(token)), { origin: 'https://evil.example' })).toEqual({ status: 403 })
  expect(await connect(`${ws}?token=${token}`, {})).toEqual({ status: 401 })
})

test('session token as bearer is rejected on the external ws', async () => {
  const { ws } = await opened()
  expect(await connect(ws, bearer(TOKEN))).toEqual({ status: 401 })
})

test('revoking from the computer closes the app socket with 4401', async () => {
  const { t, ext, ws } = await opened()
  const { token } = (await (await claimApp(t, ext)).json()) as AppPaired
  const ok = await connect(await ticketUrl(ws, bearer(token)), {})
  if (ok.status !== 'open') throw new Error('did not open')
  const closed = new Promise<number>((r) => ok.ws.once('close', (c) => r(c)))
  const [d] = (await (await t.local('/api/v1/devices')).json()) as DeviceSummary[]
  await t.local(`/api/v1/devices/${d!.id}`, { method: 'DELETE' })
  expect(await closed).toBe(4401)
  const r = await phoneFetch(`${ext}/api/v1/whoami`, { headers: bearer(token) })
  expect(r.status).toBe(401)
  expect(await r.json()).toMatchObject({ code: 'unauthorized' })
})

test('app can revoke itself without the admin lock and leaves other devices', async () => {
  const { t, ext, ws } = await opened()
  const { cookie } = await pair(t, ext)
  const { token } = (await (await claimApp(t, ext)).json()) as AppPaired
  const ok = await connect(await ticketUrl(ws, bearer(token)), {})
  if (ok.status !== 'open') throw new Error('did not open')
  const closed = new Promise<number>((r) => ok.ws.once('close', (c) => r(c)))
  expect((await phoneFetch(`${ext}/api/v1/pair`, { method: 'DELETE' })).status).toBe(401)
  expect(
    (
      await phoneFetch(`${ext}/api/v1/pair`, {
        method: 'DELETE',
        headers: { ...bearer(token), dpop: proof(ext + '/api/v1/pair', 'DELETE') },
      })
    ).status,
  ).toBe(200)
  expect(await closed).toBe(4401)
  expect(
    (await fetch(`${ext}/api/v1/hosts`, { headers: { ...bearer(token), dpop: proof(ext + '/api/v1/hosts', 'GET') } }))
      .status,
  ).toBe(401)
  expect((await phoneFetch(`${ext}/api/v1/hosts`, { headers: { cookie } })).status).toBe(200)
  const left = (await (await t.local('/api/v1/devices')).json()) as DeviceSummary[]
  expect(left.map((d) => d.name)).toEqual(['iPhone'])
})

test('signed pairing binds the device across HTTP and upgrades and rejects stale, replayed and mismatched proofs', async () => {
  const { t, ext, ws } = await opened()
  const { token } = (await (await claimApp(t, ext, { dpop: proof(ext + '/api/v1/pair') })).json()) as AppPaired
  const url = ext + '/api/v1/ws-ticket'
  const issue = (dpop: string) => phoneFetch(url, { method: 'POST', headers: { ...bearer(token), dpop } })
  const jwt = proof(url)
  const res = await issue(jwt)
  expect(res.status).toBe(200)
  for (const invalid of [
    jwt,
    signer()(url),
    proof(url, 'GET'),
    proof(url, 'POST', 1),
    proof(ext + '/api/v1/hosts'),
    jwt.slice(0, -5) + 'xxxxx',
  ]) {
    expect((await issue(invalid)).status).toBe(401)
  }
  expect((await fetch(ext + '/api/v1/hosts', { headers: bearer(token) })).status).toBe(401)
  const [device] = (await (await t.local('/api/v1/devices')).json()) as DeviceSummary[]
  await t.local('/api/v1/devices/' + device!.id, { method: 'DELETE' })
  const { ticket } = (await res.json()) as { ticket: string }
  expect((await connect(ws + '?ticket=' + ticket, {})).status).toBe(401)
})

test('only requests of a registered device take up room in the replay record', async () => {
  const { t, ext } = await opened()
  const { token } = (await (await claimApp(t, ext, { dpop: proof(ext + '/api/v1/pair') })).json()) as AppPaired
  for (const path of ['/api/v1/ws-ticket', '/api/v1/video/studio-ticket']) {
    const dpop = proof(ext + path)
    const call = async (key: string) =>
      (await fetch(ext + path, { method: 'POST', headers: { ...bearer(key), dpop } })).status
    // A refused stranger leaves nothing behind, so the same proof still counts as unused.
    expect([path, await call('stranger'), await call(token), await call(token)]).toEqual([path, 401, 200, 401])
  }
})

test('native media reads reuse only a file-specific grant and stop on revocation', async () => {
  const { t, ext } = await opened()
  const { cookie } = await pair(t, ext)
  const url = ext + '/api/v1/hosts/missing/files/raw?worktree=tree&path=file.mp4'
  const response = await phoneFetch(url, { method: 'POST', headers: { cookie } })
  expect(response.status).toBe(200)
  const { grant } = (await response.json()) as { grant: string }
  const headers = { authorization: 'Media ' + grant, range: 'bytes=0-99' }
  for (let n = 0; n < 2; n++) expect((await fetch(url, { headers })).status).toBe(404)
  expect((await fetch(url + '2', { headers })).status).toBe(401)
  expect((await fetch(url, { method: 'POST', headers })).status).toBe(401)
  const [device] = (await (await t.local('/api/v1/devices')).json()) as DeviceSummary[]
  await t.local('/api/v1/devices/' + device!.id, { method: 'DELETE' })
  expect((await fetch(url, { headers })).status).toBe(401)
})
