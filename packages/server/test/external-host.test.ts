import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { ExternalAccess, type ExternalOptions } from '../src/app/external.js'

let lastServer: EventEmitter
vi.mock('node:http', async (original) => ({
  ...(await original<typeof import('node:http')>()),
  createServer: (_options: unknown, request: () => void) => {
    const server = new EventEmitter().on('request', request)
    lastServer = server
    return Object.assign(server, {
      listen: (_port: number, _host: string, ready: () => void) => ready(),
      address: () => ({ port: 47801 }),
    })
  },
}))
vi.mock('@hono/node-server', () => ({ getRequestListener: () => dispatch }))
vi.mock('../src/app/http.js', async () => {
  const { Hono } = await import('hono')
  return { createApi: () => new Hono() }
})

function dispatch(_req: unknown, res: import('node:http').ServerResponse) {
  res.writeHead(200).end()
}

async function fixture(mode: 'main' | 'gated' | 'open') {
  const calls: string[] = []
  const origins = ['https://phone.example.com', 'https://proxy.example.com:8443']
  const tailscale = {
    status: vi.fn(async () => ({ ok: true, url: 'https://old.example.ts.net:47843' })),
    serve: vi.fn(async () => {}),
  }
  const access = new ExternalAccess({
    port: 0,
    remote: new EventEmitter(),
    review: {},
    store: {
      transaction: (run: () => void) => run(),
      setSetting() {},
      getSetting: (key: string, fallback: unknown) => (key === 'remoteEnabled' ? true : fallback),
    },
    tailscale,
    log() {},
    createWs: () => ({ handleUpgrade: () => calls.push('upgrade') }),
  } as unknown as ExternalOptions)
  const gate = async (jwt: string | undefined) => {
    calls.push('gate')
    return jwt === 'allowed'
  }
  if (mode === 'main') await access.resume()
  else await access.listen(0, () => origins, mode === 'gated' ? gate : undefined)
  const server = lastServer
  function request(hosts: string[]) {
    return {
      headers: { host: hosts[0], 'x-forwarded-host': 'phone.example.com', 'cf-access-jwt-assertion': 'allowed' },
      headersDistinct: { host: hosts },
    }
  }
  function http(...hosts: string[]) {
    let status: number | undefined
    server.emit('request', request(hosts), {
      writeHead(code: number) {
        status = code
        return this
      },
      end() {},
    })
    return status
  }
  async function upgrade(hosts: string[], authenticated = true) {
    calls.length = 0
    const req = request(hosts)
    if (!authenticated) Reflect.deleteProperty(req.headers, 'cf-access-jwt-assertion')
    const socket = { destroy: () => calls.push('destroy'), end: () => calls.push('end') }
    server.emit('upgrade', req, socket, Buffer.alloc(0))
    await setImmediate()
    return [...calls]
  }
  return { http, upgrade, origins, access, tailscale, server }
}

const rejected = [
  ['other.example.com'],
  [],
  ['phone.example.com', 'other.example.com'],
  ['phone.example.com:444'],
  ['phone.example.com:80'],
  ['phone.example.com/path'],
  ['user@phone.example.com'],
  ['localhost:47802'],
  ['proxy.example.com'],
]

for (const mode of ['gated', 'open'] as const) {
  test(`HTTP rejects unknown or ambiguous Host before dispatch (${mode})`, async () => {
    const { http } = await fixture(mode)
    for (const hosts of rejected) expect(http(...hosts)).toBe(421)
  })

  test(`WS rejects unknown or ambiguous Host before authentication (${mode})`, async () => {
    const { upgrade } = await fixture(mode)
    for (const hosts of rejected) expect(await upgrade(hosts)).toEqual(['destroy'])
  })

  test(`HTTP and WS follow the current tunnel and bound port (${mode})`, async () => {
    const { http, upgrade, origins } = await fixture(mode)
    const accepted = mode === 'gated' ? ['gate', 'upgrade'] : ['upgrade']
    for (const host of [
      'PHONE.example.com',
      'phone.example.com:443',
      'proxy.example.com:8443',
      '127.0.0.1:47801',
      'localhost:47801',
    ]) {
      expect(http(host)).toBe(200)
      expect(await upgrade([host])).toEqual(accepted)
    }
    origins[0] = 'https://new.example.com'
    expect(http('phone.example.com')).toBe(421)
    expect(await upgrade(['phone.example.com'])).toEqual(['destroy'])
    expect(http('new.example.com')).toBe(200)
    expect(await upgrade(['new.example.com'])).toEqual(accepted)
  })
}

test('an allowed Host still requires Access on gated upgrades', async () => {
  const { upgrade } = await fixture('gated')
  expect(await upgrade(['phone.example.com'], false)).toEqual(['gate', 'end'])
})

test('a successful Tailscale refresh replaces the Host on the existing listener', async () => {
  const { access, tailscale, server, http, upgrade } = await fixture('main')
  const oldHost = 'old.example.ts.net:47843'
  const newHost = 'new.example.ts.net:47843'
  expect(http(oldHost)).toBe(200)
  expect(await upgrade([oldHost])).toEqual(['upgrade'])
  tailscale.status.mockResolvedValueOnce({ ok: true, url: `https://${newHost}` })
  const status = await access.patch({ enabled: true })
  expect(status.url).toBe(`https://${newHost}`)
  expect(tailscale.serve.mock.calls).toEqual([[47801], [47801]])
  expect(lastServer).toBe(server)
  expect.soft(http(oldHost)).toBe(421)
  expect.soft(await upgrade([oldHost])).toEqual(['destroy'])
  expect(http(newHost)).toBe(200)
  expect(await upgrade([newHost])).toEqual(['upgrade'])
})
