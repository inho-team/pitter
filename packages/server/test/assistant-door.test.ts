import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test, vi } from 'vitest'
import { ADDRESS, API, fakeTailscale, proxy, SITE, start } from './assistant-door-fixture.js'
import { cleanup } from './cli-fixture.js'
import { connect } from './external-fixture.js'
import { TOKEN } from './helpers.js'

test('opens only while the switch is on and an assistant is connected', async () => {
  const t = await start()
  expect(existsSync(join(t.dataDir, 'assistant-connections.db'))).toBe(false)
  await t.enable()
  expect(t.ts.changes).toEqual([])
  const { connection, key } = await t.add()
  expect(await t.access()).toEqual({ enabled: true, address: ADDRESS, connections: [connection] })
  const local = t.base()
  expect(t.ts.changes).toEqual([['funnel', '--bg', '--https=443', local]])
  expect((await t.call('/v1/tasks', {}, key)).status).toBe(200)
  await t.enable(false)
  expect(t.ts.changes.at(-1)).toEqual(['funnel', '--https=443', 'off'])
  await expect(fetch(local)).rejects.toThrow()
  await t.enable()
  expect((await t.call('/v1/tasks', {}, key)).status).toBe(200)
  await t.ui('DELETE', `${API}/${connection.id}`)
  expect(t.ts.config).toEqual({})
  expect(await t.access()).toEqual({ enabled: true, connections: [] })
})

test('closes the public address on shutdown and opens it again with the same connections', async () => {
  const t = await start()
  await t.enable()
  const { key } = await t.add()
  await t.stop()
  expect(t.ts.config).toEqual({})
  const again = await start({ tailscale: t.ts, dataDir: t.dataDir })
  expect((await again.call('/v1/tasks', {}, key)).status).toBe(200)
})

test.each(['switched off', 'disconnected'])('stays closed after a restart once %s', async (how) => {
  const t = await start()
  await t.enable()
  const { connection, key } = await t.add()
  const local = t.base()
  if (how === 'disconnected') await t.ui('DELETE', `${API}/${connection.id}`)
  else await t.enable(false)
  await t.stop()
  t.ts.changes.length = 0
  const again = await start({ tailscale: t.ts, dataDir: t.dataDir, port: Number(new URL(local).port) })
  const off = how === 'switched off'
  expect(await again.access()).toEqual({ enabled: !off, connections: off ? [connection] : [] })
  expect([t.ts.changes, t.ts.config]).toEqual([[], {}])
  await expect(fetch(local)).rejects.toThrow()
  // Opening it for another assistant does not bring a disconnected key back.
  await again.enable()
  await again.add('muse')
  expect((await again.call('/v1/tasks', {}, key)).status).toBe(off ? 200 : 401)
})

test('takes back its own entry after a crash, even when the local port changed', async () => {
  const ts = fakeTailscale()
  const t = await start({ tailscale: ts })
  await t.enable()
  const { key } = await t.add()
  const left = structuredClone(ts.config)
  // The first server closes its entry, so put it back the way a crash would leave it.
  await t.stop()
  const db = new DatabaseSync(join(t.dataDir, 'pitter.db'))
  const target = (left.Web as Record<string, { Handlers: { '/': { Proxy: string } } }>)[SITE]!.Handlers['/'].Proxy
  db.prepare("UPDATE settings SET value = ? WHERE key = 'assistantFunnel'").run(JSON.stringify(target))
  db.close()
  ts.config = left
  const again = await start({ tailscale: ts, dataDir: t.dataDir })
  expect((await again.call('/v1/tasks', {}, key)).status).toBe(200)
})

test.each(['opens', 'stays closed'])(
  'removes the address an earlier version left on port 10000 when it %s',
  async (how) => {
    const ts = fakeTailscale()
    const t = await start({ tailscale: ts })
    await t.enable()
    await t.add()
    const target = t.base()
    if (how === 'stays closed') await t.enable(false)
    await t.stop()
    const db = new DatabaseSync(join(t.dataDir, 'pitter.db'))
    db.prepare("UPDATE settings SET value = ? WHERE key = 'assistantFunnel'").run(JSON.stringify(target))
    db.close()
    ts.config = proxy(target, true, 10000)
    ts.changes.length = 0
    const again = await start({ tailscale: ts, dataDir: t.dataDir })
    expect(ts.changes[0]).toEqual(['funnel', '--https=10000', 'off'])
    expect((await again.access()).address).toBe(how === 'opens' ? ADDRESS : undefined)
    expect(Object.keys(ts.config.TCP ?? {})).toEqual(how === 'opens' ? ['443'] : [])
  },
)

test("leaves someone else's entry on port 10000 alone", async () => {
  const t = await start()
  await t.enable()
  await t.add()
  await t.stop()
  const theirs = proxy('http://127.0.0.1:9999', true, 10000)
  t.ts.config = theirs
  t.ts.changes.length = 0
  await start({ tailscale: t.ts, dataDir: t.dataDir })
  expect(t.ts.changes.every((c) => !c.includes('--https=10000'))).toBe(true)
})

test.each([
  ['a serve entry', proxy('http://127.0.0.1:9999', false)],
  ['a funnel entry', proxy('http://127.0.0.1:9999')],
  ['a TCP forwarder', { TCP: { 443: { TCPForward: '127.0.0.1:22' } } }],
  ['a foreground session', { Foreground: { abc: proxy('http://127.0.0.1:9999') } }],
  ['several paths', { ...proxy('x'), Web: { [SITE]: { Handlers: { '/a': { Text: 'a' }, '/': { Text: 'b' } } } } }],
])('leaves port 443 alone when %s holds it', async (_name, config) => {
  const t = await start()
  t.ts.config = config
  await t.enable()
  await t.add()
  expect(await t.access()).toMatchObject({ problem: expect.stringContaining('port 443') })
  expect((await t.access()).address).toBeUndefined()
  await t.enable(false)
  await t.stop()
  expect(t.ts.changes).toEqual([])
  expect(t.ts.config).toBe(config)
})

test('does not turn off an entry that someone put in place of its own', async () => {
  const t = await start()
  await t.enable()
  await t.add()
  const theirs = proxy('http://127.0.0.1:9999')
  t.ts.config = theirs
  await t.enable(false)
  await t.stop()
  expect(t.ts.config).toBe(theirs)
})

test('says why it is closed and opens by itself once Tailscale is ready', async () => {
  const t = await start()
  t.ts.state = 'Stopped'
  await t.enable()
  const { key } = await t.add()
  expect((await t.access()).problem).toContain('signed out')
  t.ts.state = 'Running'
  t.ts.allowed = false
  await vi.waitFor(async () => expect((await t.access()).problem).toContain('Allow Funnel'))
  expect((await t.access()).address).toBeUndefined()
  t.ts.allowed = true
  await vi.waitFor(async () => expect((await t.access()).address).toBe(ADDRESS))
  expect((await t.access()).problem).toBeUndefined()
  expect((await t.call('/v1/tasks', {}, key)).status).toBe(200)
})

test('does not publish a local port that another program holds', async () => {
  const other = createServer()
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r))
  cleanup.push(() => new Promise((r) => other.close(r)))
  const { port } = other.address() as AddressInfo
  const t = await start({ port })
  await t.enable()
  await t.add()
  expect((await t.access()).problem).toContain(`port ${port}`)
  expect(t.ts.changes).toEqual([])
})

test('serves nothing of the app, the screen or a WebSocket', async () => {
  const t = await start()
  await t.enable()
  const { key } = await t.add()
  for (const path of [
    '/',
    '/index.html',
    '/api/v1/hosts',
    '/api/v1/whoami',
    API,
    '/cli/v1/lookup',
    '/install.sh',
    '/peer',
  ])
    for (const token of [key, TOKEN]) {
      const r = await t.call(path, {}, token)
      expect([path, r.status, r.headers.get('cache-control')]).toEqual([path, 404, 'no-store'])
    }
  expect((await t.call('/api/v1/pair', { method: 'POST', body: '{}' })).status).toBe(404)
  expect((await t.call('/v1/tasks', {}, TOKEN)).status).toBe(401)
  for (const path of ['/ws', '/api/v1/ws', '/mcp', '/v1/tasks'])
    expect(await connect(t.base().replace('http', 'ws') + path, { authorization: `Bearer ${key}` })).not.toMatchObject({
      status: 'open',
    })
})

test('refuses a missing, wrong or disconnected key, and slows down guessing without locking out the right one', async () => {
  const t = await start()
  await t.enable()
  const { key, connection } = await t.add()
  await t.add('muse')
  const none = await t.call('/mcp', { method: 'POST', body: '{}' })
  expect(none.status).toBe(401)
  expect(none.headers.get('www-authenticate')).toBe(
    `Bearer resource_metadata="${ADDRESS}/.well-known/oauth-protected-resource/mcp"`,
  )
  const guess = () => t.call('/v1/tasks', {}, `pitter_key_${randomBytes(32).toString('base64url')}`)
  expect((await guess()).status).toBe(401)
  for (let i = 0; i < 20; i++) await guess()
  const slowed = await guess()
  expect([slowed.status, slowed.headers.get('retry-after')]).toEqual([429, '60'])
  expect((await t.call('/v1/tasks', {}, key)).status).toBe(200)
  await t.ui('DELETE', `${API}/${connection.id}`)
  expect((await t.call('/v1/tasks', {}, key)).status).not.toBe(200)
  expect(t.logs.join('\n')).not.toContain('pitter_key_')
})

test('counts wrong keys for each sender behind the proxy, whatever address the sender claims', async () => {
  const t = await start()
  await t.enable()
  const { key } = await t.add()
  let sender = '192.0.2.1'
  // Like Tailscale, it replaces X-Forwarded-For with the address it saw.
  const front = createHttpServer(async (req, res) => {
    const { authorization = '' } = req.headers
    const r = await fetch(t.base() + req.url, { headers: { authorization, 'x-forwarded-for': sender } })
    res.writeHead(r.status).end(await r.text())
  })
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r))
  cleanup.push(() => new Promise((r) => front.close(r)))
  const url = `http://127.0.0.1:${(front.address() as AddressInfo).port}/v1/tasks`
  const send = async (token: string, claimed: string) =>
    (await fetch(url, { headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': claimed } })).status
  const wrong = () => `pitter_key_${randomBytes(32).toString('base64url')}`
  for (let i = 0; i < 20; i++) expect(await send(wrong(), `198.51.100.${i}`)).toBe(401)
  expect(await send(wrong(), '198.51.100.99')).toBe(429)
  expect(await send(key!, '198.51.100.99')).toBe(200)
  sender = '192.0.2.2'
  expect(await send(wrong(), '192.0.2.1')).toBe(401)
})

test('limits the body and explains a bad request', async () => {
  const t = await start()
  await t.enable()
  const { key } = await t.add()
  const post = (body: string) => t.call('/v1/tasks', { method: 'POST', body }, key)
  expect((await post(JSON.stringify({ request: 'x'.repeat(70_000) }))).status).toBe(413)
  expect((await post('{')).status).toBe(400)
  const missing = await post('{}')
  expect([missing.status, await missing.text()]).toEqual([400, expect.stringContaining('request')])
  expect((await t.call(`/v1/tasks/${crypto.randomUUID()}`, {}, key)).status).toBe(404)
  expect((await t.call('/mcp', {}, key)).status).toBe(405)
})

test('does not connect an assistant to a project that is not there', async () => {
  const t = await start()
  const { connection } = await t.add()
  const gone = { service: 'muse', name: 'Muse', hostId: connection.hostId, worktreeId: 'r1::/gone' }
  expect((await t.ui('POST', API, gone)).status).toBe(404)
  expect((await t.ui('POST', API, { ...gone, service: 'other' })).status).toBe(400)
  expect((await t.access()).connections).toEqual([connection])
})
