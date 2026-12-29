import { once } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import WebSocket from 'ws'
import { ExecutionTunnels } from '../src/app/execution-tunnels.js'
import { ExecutionGrants } from '../src/remote/execution-grants.js'
import { start } from './external-fixture.js'
import { tempStore } from './temp-store.js'

const base = '/api/v1/execution'
const box = { seal: async (s: string) => Buffer.from(s), open: async (b: Buffer) => b.toString() }

async function fixture() {
  const owner = await start('ok', undefined, { orcaEnabled: false, cliPort: 0, cloudflarePort: 0, secrets: box })
  const { port } = await owner.enable()
  const origin = 'http://127.0.0.1:' + port
  await owner.server.openLocalProject!(mkdtempSync(join(tmpdir(), 'tunnel-project-')))
  const { projects } = (await (await owner.local(base)).json()) as {
    projects: { hostId: string; worktreeId: string }[]
  }
  const { hostId, worktreeId } = projects[0]!
  const post = (body: unknown) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const offer = (ports?: number[], capabilities: string[] = []) =>
    owner.local(base + '/invite', post({ hostId, worktreeId, capabilities, ports }))
  const grants = new ExecutionGrants(tempStore(), box)
  const tunnels = new ExecutionTunnels(
    grants,
    () => false,
    () => {},
  )
  const pair = async (ports?: number[], capabilities?: string[]) => {
    const { invite } = (await (await offer(ports, capabilities)).json()) as { invite: unknown }
    const { body } = grants.prepare(invite)
    const reply = await (await fetch(origin + base + '/peer/claim', post(body))).json()
    const { id } = await grants.save(invite, reply)
    const caller = await grants.caller(id)
    vi.spyOn(grants, 'caller').mockResolvedValue({ ...caller, address: origin.replace('http:', 'ws:') })
    return { id, host: 'execution:' + id, token: caller.token }
  }
  return { owner, origin, port: port!, offer, pair, tunnels }
}

test('requires explicit consent per port and rejects reserved and active Pitter ports', async () => {
  const { offer, pair, tunnels, port } = await fixture()
  for (const ports of [undefined, [], [0], [65536], [47801], [port], [3000, 3000]]) {
    expect((await offer(ports)).status).toBe(403)
  }
  const { host } = await pair(undefined, ['chat'])
  await expect(tunnels.connect(host)).rejects.toThrow()
})

test('a port-only grant carries bytes both ways and revoking it cuts the active stream', async () => {
  const { owner, pair, tunnels, origin } = await fixture()
  const site = createServer((socket) => {
    socket.on('error', () => socket.destroy())
    socket.pipe(socket)
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  onTestFinished(() => {
    site.close()
  })
  const port = (site.address() as AddressInfo).port
  const { id, host, token } = await pair([port])
  const tunnel = await tunnels.connect(host)
  onTestFinished(() => tunnel.close())
  await expect(tunnel.open(port, 'example.com')).rejects.toThrow()
  await expect(tunnel.open(port - 1)).rejects.toThrow()
  const probe = (p: number, auth: string, headers: Record<string, string> = {}) => {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + base + '/peer/tunnel', {
      headers: {
        authorization: 'Bearer ' + auth,
        'x-pitter-tunnel': JSON.stringify({ id, version: 1, port: p, host: '127.0.0.1' }),
        ...headers,
      },
    })
    return once(ws, 'open').finally(() => ws.terminate())
  }
  await expect(probe(port, 'wrong')).rejects.toThrow()
  await expect(probe(port - 1, token)).rejects.toThrow()
  await expect(probe(port, token, { origin: 'https://example.com' })).rejects.toThrow()
  const stream = await tunnel.open(port, 'localhost')
  const data = once(stream, 'data')
  stream.write('hello')
  expect(String((await data)[0])).toBe('hello')
  const ended = once(stream, 'end')
  expect((await owner.local(base + '/' + id, { method: 'DELETE' })).ok).toBe(true)
  await ended
  await expect(tunnel.open(port)).rejects.toThrow()
})

test('a caller revokes its own grant and loses access to an existing connection', async () => {
  const { pair, tunnels } = await fixture()
  const site = createServer((socket) => socket.on('error', () => socket.destroy()))
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  onTestFinished(() => {
    site.close()
  })
  const port = (site.address() as AddressInfo).port
  const { host, id } = await pair([port])
  const tunnel = await tunnels.connect(host)
  onTestFinished(() => tunnel.close())
  const stream = await tunnel.open(port)
  const ended = once(stream, 'end')
  stream.resume()
  expect(tunnels.revoke(id)).toBe(true)
  await ended
  await expect(tunnel.open(port)).rejects.toThrow()
})
