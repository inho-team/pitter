import { phoneFetch, ticketUrl } from './socket-ticket.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Duplex, PassThrough } from 'node:stream'
import { defaultScrcpyJarPath } from '../src/devices/scrcpy-asset.js'
import type { DeviceListResponse, DeviceStatus, RemoteStatus } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import WebSocket from 'ws'
import { DeviceService } from '../src/devices/devices.js'
import { startPitterServer } from '../src/index.js'
import { until } from './device-fakes.js'
import { TOKEN } from './helpers.js'

const tools = vi.hoisted(() => ({ run: vi.fn(), launch: vi.fn(), dial: vi.fn(), boot: vi.fn() }))
vi.mock('../src/devices/local-tools.js', () => tools)

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function start() {
  vi.resetAllMocks()
  const video = new PassThrough()
  const sent: Buffer[] = []
  const input = new Duplex({
    read() {},
    write(data, _, done) {
      sent.push(data)
      done()
    },
  })
  video.write(Buffer.from('0068323634000001e000000320', 'hex'))
  tools.launch.mockReturnValue(new PassThrough())
  tools.dial.mockResolvedValueOnce(video).mockResolvedValueOnce(input)
  tools.run.mockImplementation(async (tool: string, args: string[]) => {
    if (tool === 'xcrun') return JSON.stringify({ devices: {} })
    if (args.includes('devices')) return 'emulator-5554 device model:Pixel_9\n'
    if (args.includes('name')) return 'Pixel_9\nOK\n'
    if (args.includes('getprop')) return '1'
    if (args.includes('tcp:0')) return '45678'
    return ''
  })
  const size = async (n: number) => vi.waitFor(() => expect(tools.launch.mock.calls[0]?.[1]).toContain('max_size=' + n))
  const server = await startPitterServer({
    dataDir: mkdtempSync(join(tmpdir(), 'krill-devws-')),
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    localProviders: [],
    scrcpyJarPath: defaultScrcpyJarPath(),
    log: () => {},
    tailscale: async (args) => (args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''),
  })
  close = server.close
  const local = (path: string, init: RequestInit = {}) =>
    phoneFetch(`${server.url}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...init.headers },
    })
  const hosts = (await (await local('/api/v1/hosts')).json()) as { id: string; isLocal: boolean }[]
  return { size, video, sent, server, local, hostId: hosts.find((h) => h.isLocal)!.id }
}

type Conn = { ws: WebSocket; status: 'open'; got: (DeviceStatus | Buffer)[] } | { status: number }

function connect(url: string, headers: Record<string, string>) {
  return new Promise<Conn>((resolve) => {
    const ws = new WebSocket(url, { headers })
    const got: (DeviceStatus | Buffer)[] = []
    ws.on('message', (m, binary) => got.push(binary ? (m as Buffer) : (JSON.parse(String(m)) as DeviceStatus)))
    ws.once('open', () => resolve({ ws, status: 'open', got }))
    ws.once('unexpected-response', (_q, res) => resolve({ status: res.statusCode ?? 0 }))
    ws.once('error', () => resolve({ status: -1 }))
  })
}

const closeCode = (ws: WebSocket) => new Promise<number>((r) => ws.once('close', (code) => r(code)))
const enc = encodeURIComponent

test('rest lists, opens and shuts down devices', async () => {
  const t = await start()
  const list = (await (await t.local(`/api/v1/hosts/${t.hostId}/devices`)).json()) as DeviceListResponse
  expect(list.devices.map((d) => [d.id, d.state])).toEqual([['android:Pixel_9', 'booted']])
  const r = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('android:Pixel_9')}/open`, {
    method: 'POST',
    body: JSON.stringify({ phone: true }),
  })
  expect(r.status).toBe(200)
  expect(((await r.json()) as { session: string }).session).toMatch(/./)
  await t.size(1024)
  const off = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('android:Pixel_9')}/shutdown`, { method: 'POST' })
  expect(off.status).toBe(204)
  expect(tools.run.mock.calls.some(([, args]) => args.join(' ') === '-s emulator-5554 emu kill')).toBe(true)
  const missing = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('android:Gone_AVD')}/shutdown`, {
    method: 'POST',
  })
  expect(missing.status).toBe(404)
  expect(await missing.json()).toEqual({ code: 'not_found', message: 'Could not find the running emulator' })
  const bad = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('nope')}/open`, { method: 'POST' })
  expect(bad.status).toBe(400)
  expect((await t.local(`/api/v1/hosts/missing/devices`)).status).toBe(404)
})

test('requires auth like api ws', async () => {
  const t = await start()
  const base = `${t.server.url.replace('http', 'ws')}/api/v1/device-ws?session=x`
  expect(await connect(base, { origin: t.server.url })).toEqual({ status: 401 })
  expect(await connect(await ticketUrl(base), { origin: 'https://evil.example' })).toEqual({ status: 403 })
})

test('unknown session closes with 4404', async () => {
  const t = await start()
  const c = await connect(await ticketUrl(`${t.server.url.replace('http', 'ws')}/api/v1/device-ws?session=nope`), {
    origin: t.server.url,
  })
  if (c.status !== 'open') throw new Error(`did not open ${c.status}`)
  expect(await closeCode(c.ws)).toBe(4404)
})

test('invalid input is ignored with error status', async () => {
  const t = await start()
  const r = await t.local(`/api/v1/hosts/${t.hostId}/devices/${enc('android:Pixel_9')}/open`, { method: 'POST' })
  const { session } = (await r.json()) as { session: string }
  const c = await connect(
    await ticketUrl(`${t.server.url.replace('http', 'ws')}/api/v1/device-ws?session=${session}`),
    {
      origin: t.server.url,
    },
  )
  if (c.status !== 'open') throw new Error('did not open')
  await until(() => c.got.some((m) => !Buffer.isBuffer(m) && m.state === 'live'), 'live')
  // A session opened by the desktop is 1600.
  await t.size(1600)
  c.ws.send('{"type":"nope"}')
  c.ws.send('not json')
  const bad = await until(() => {
    const b = c.got.filter((m): m is DeviceStatus => !Buffer.isBuffer(m) && m.code === 'bad_input')
    return b.length >= 2 && b
  }, 'bad_input twice')
  expect(bad[0]).toMatchObject({ type: 'status', state: 'live', code: 'bad_input' })
  // The text for a failed input does not carry adb's own words (the serial).
  tools.run.mockRejectedValueOnce(new Error('adb: device emulator-5554 offline'))
  c.ws.send(JSON.stringify({ type: 'rotate' }))
  const failed = await until(
    () => c.got.find((m): m is DeviceStatus => !Buffer.isBuffer(m) && m.code === 'input_failed'),
    'input_failed',
  )
  expect(failed.state).toBe('live')
  expect(JSON.stringify(c.got.filter((m) => !Buffer.isBuffer(m)))).not.toContain('emulator-5554')
  c.ws.send(JSON.stringify({ type: 'button', name: 'back' }))
  await until(() => t.sent.length > 0, 'key input')
  expect(t.sent[0]!.readUInt32BE(2)).toBe(4)
  t.video.write(Buffer.from('8000000000000000000000020102', 'hex'))
  await until(() => c.got.some((m) => Buffer.isBuffer(m)), 'binary frame')
  expect((c.got.find((m) => Buffer.isBuffer(m)) as Buffer)[0]).toBe(2)
  c.ws.close()
})

test('revoked phone device-ws closes', async () => {
  const t = await start()
  const { port } = (await (
    await t.local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
  ).json()) as RemoteStatus
  const ext = `http://127.0.0.1:${port}`
  const { code } = (await (await t.local('/api/v1/remote/code', { method: 'POST' })).json()) as { code: string }
  const pr = await phoneFetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: 'iPhone' }),
  })
  const cookie = (pr.headers.get('set-cookie') ?? '').split(';')[0]!
  const [registered] = (await (await t.local('/api/v1/devices')).json()) as { id: string }[]
  const restriction = '/api/v1/admin-lock/devices/' + registered!.id + '/restriction'
  const open = ext + '/api/v1/hosts/' + t.hostId + '/devices/' + enc('android:Pixel_9') + '/open'
  expect((await phoneFetch(open, { method: 'POST', headers: { cookie } })).status).toBe(403)
  expect((await t.local(restriction, { method: 'PUT', body: JSON.stringify({ restricted: false }) })).ok).toBe(true)
  // A session opened by a phone gets the phone size (1024) even without phone in the body.
  const r = await phoneFetch(`${ext}/api/v1/hosts/${t.hostId}/devices/${enc('android:Pixel_9')}/open`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: '{}',
  })
  const { session } = (await r.json()) as { session: string }
  await t.size(1024)
  const c = await connect(await ticketUrl(`ws://127.0.0.1:${port}/api/v1/device-ws?session=${session}`, { cookie }), {
    origin: ext,
    cookie,
  })
  if (c.status !== 'open') throw new Error(`did not open ${c.status}`)
  const closed = closeCode(c.ws)
  const [d] = (await (await t.local('/api/v1/devices')).json()) as { id: string }[]
  await t.local(`/api/v1/devices/${d!.id}`, { method: 'DELETE' })
  expect(await closed).toBe(4401)
})

test('the mark for being able to receive H.264 comes in the address', async () => {
  const t = await start()
  const attach = vi.spyOn(DeviceService.prototype, 'attachViewer')
  try {
    const base = `${t.server.url.replace('http', 'ws')}/api/v1/device-ws?session=nope`
    for (const url of [base, `${base}&h264=1`]) {
      const c = await connect(await ticketUrl(url), { origin: t.server.url })
      if (c.status !== 'open') throw new Error(`did not open ${c.status}`)
      await closeCode(c.ws)
    }
    expect(attach.mock.calls.map(([, v]) => v.h264)).toEqual([false, true])
  } finally {
    attach.mockRestore()
  }
})
