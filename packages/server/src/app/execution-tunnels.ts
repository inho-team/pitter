import type { IncomingMessage } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import { pipeline, type Duplex } from 'node:stream'
import { createWebSocketStream, WebSocket, WebSocketServer } from 'ws'
import * as z from 'zod'
import { EXECUTION_PREFIX, type Tunnel } from '../browser/browser-route.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { ListenerGate } from '../remote/cloudflare.js'
import type { ExecutionGrants } from '../remote/execution-grants.js'

const path = '/api/v1/execution/peer/tunnel'
const maxPayload = 1024 * 1024
const limit = 64
const loopback = z.enum(['127.0.0.1', '::1', 'localhost'])
const target = z.strictObject({ id: z.uuid(), version: z.literal(1), port: z.int().min(1).max(65535), host: loopback })
type Upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => void
export type TunnelListener = { wrap(next: Upgrade): Upgrade; close(): void }

export class ExecutionTunnels {
  private readonly outgoing = new Map<WebSocket, string>()
  private readonly incoming = new Map<Duplex, string>()

  constructor(
    readonly grants: ExecutionGrants,
    readonly blocked: (port: number) => boolean,
    private readonly onRevoke: (host: string) => void,
  ) {}

  revoke(id: string) {
    if (!this.grants.revoke(id)) return false
    for (const [socket, key] of this.incoming) if (key === id) socket.destroy()
    for (const [ws, key] of this.outgoing) if (key === id) ws.terminate()
    this.onRevoke(EXECUTION_PREFIX + id)
    return true
  }

  allowed(host: string, port?: number): boolean {
    const grant = this.grants.get(host.slice(EXECUTION_PREFIX.length))
    if (grant?.role !== 'caller' || !grant.ports?.length) return false
    return port === undefined || (grant.ports.includes(port) && !this.blocked(port))
  }

  async connect(host: string): Promise<Tunnel> {
    if (!this.allowed(host)) throw Error('Connection unavailable')
    const id = host.slice(EXECUTION_PREFIX.length)
    const sockets = new Set<WebSocket>()
    let closed = false
    const live = (port: number) => !closed && this.allowed(host, port)
    return {
      get closed() {
        return closed
      },
      close() {
        closed = true
        for (const ws of sockets) ws.terminate()
      },
      open: async (port, name = '127.0.0.1') => {
        const packet = target.parse({ id, version: 1, host: name, port })
        if (!live(port)) throw Error('Port unavailable')
        const { address, token } = await this.grants.caller(id)
        if (!live(port) || this.outgoing.size >= limit) throw Error('Port unavailable')
        const ws = new WebSocket(address.replace(/^https:/i, 'wss:') + path, {
          headers: { authorization: 'Bearer ' + token, 'x-pitter-tunnel': JSON.stringify(packet) },
          maxPayload,
          perMessageDeflate: false,
          handshakeTimeout: 10000,
        })
        this.outgoing.set(ws, id)
        sockets.add(ws)
        ws.on('error', () => ws.terminate())
        ws.once('close', () => {
          this.outgoing.delete(ws)
          sockets.delete(ws)
        })
        await once(ws, 'open')
        if (!live(port)) {
          ws.terminate()
          throw Error('Connection closed')
        }
        const stream = createWebSocketStream(ws)
        stream.on('error', () => stream.destroy())
        return stream
      },
    }
  }

  listener(hosts: HostsService): TunnelListener {
    const server = new WebSocketServer({ noServer: true, maxPayload, clientTracking: false })
    const active = new Set<Duplex>()
    let closed = false
    return {
      wrap: (next) => (req, socket, head) => {
        if (req.url !== path) return next(req, socket, head)
        if (closed || active.size >= limit) return void socket.destroy()
        active.add(socket)
        socket.on('error', () => socket.destroy())
        socket.once('close', () => {
          active.delete(socket)
          this.incoming.delete(socket)
        })
        void this.accept(hosts, server, req, socket, head).catch(() => socket.destroy())
      },
      close() {
        closed = true
        for (const socket of active) socket.destroy()
        server.close()
      },
    }
  }

  private async accept(
    hosts: HostsService,
    server: WebSocketServer,
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
    const raw = req.headers['x-pitter-tunnel']
    if (req.headers.origin !== undefined || !token || typeof raw !== 'string') throw Error()
    const { id, version, port, host } = target.parse(JSON.parse(raw))
    const authorize = () => {
      const grant = this.grants.authorize(id, token, version)
      if (socket.destroyed || !grant.ports?.includes(port) || this.blocked(port)) throw Error()
      return grant
    }
    const grant = authorize()
    this.incoming.set(socket, id)
    const local = hosts.localProjects(grant.hostId)
    if (!local) throw Error()
    await local.root(grant.worktreeId)
    authorize()
    server.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => ws.terminate())
      const stream = createWebSocketStream(ws)
      const dest = connect({ host: host === 'localhost' ? '127.0.0.1' : host, port })
      socket.once('close', () => dest.destroy())
      pipeline(stream, dest, () => {})
      pipeline(dest, stream, () => {})
    })
  }
}

// Only the Tailscale listener serves execution peers. Cloudflare upgrades retain the Access gate.
export function executionUpgrade(next: Upgrade, gate?: ListenerGate, listener?: () => TunnelListener) {
  if (!gate) {
    const tunnels = listener?.()
    return { handle: tunnels?.wrap(next) ?? next, close: () => tunnels?.close() }
  }
  const handle: Upgrade = (req, socket, head) => {
    const h = req.headers['cf-access-jwt-assertion']
    void gate(Array.isArray(h) ? h[0] : h)
      .catch(() => false)
      .then((ok) => {
        if (ok) return next(req, socket, head)
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      })
      .catch(() => socket.destroy())
  }
  return { handle, close: () => {} }
}
