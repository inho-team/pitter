import { execFile } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { promisify } from 'node:util'
import { CliForwardRequest, type CliForward } from '@pitter/protocol'
import { sameToken } from '../shared/http.js'
import { Route, type Tunnel } from './browser-route.js'

/** Match the client half of this exact TCP connection. Fail closed if macOS cannot verify its owner. */
export async function sameOwner(socket: Socket) {
  const uid = process.getuid?.()
  if (uid === undefined || socket.remoteAddress !== '127.0.0.1' || !socket.remotePort) return false
  const peer = `n127.0.0.1:${socket.remotePort}->127.0.0.1:${socket.localPort}`
  try {
    const { stdout } = await promisify(execFile)(
      '/usr/sbin/lsof',
      ['-nP', '-a', '-u', String(uid), '-iTCP:' + socket.remotePort, '-sTCP:ESTABLISHED', '-Fun'],
      { timeout: 2000 },
    )
    return !socket.destroyed && stdout.split('\n').includes(peer)
  } catch {
    return false
  }
}

type Options = {
  remote(id: string, port?: number): boolean
  open(id: string): Promise<Tunnel>
  blocked(port: number): boolean
  owner?(socket: Socket): Promise<boolean>
}

export class Forwards {
  private active = new Map<CliForward, () => Promise<void>>()
  private stopped = false
  constructor(private opts: Options) {}
  list() {
    return [...this.active.keys()]
  }
  revoke() {
    for (const [entry, stop] of this.active) if (!this.opts.remote(entry.host, entry.port)) void stop()
  }
  async close() {
    this.stopped = true
    await Promise.all([...this.active.values()].map((stop) => stop()))
  }
  async start(input: CliForwardRequest) {
    const { host, port, local, minutes } = CliForwardRequest.parse(input)
    const allowed = () => !this.stopped && this.opts.remote(host, port) && !this.opts.blocked(port)
    if (!allowed() || (local && this.opts.blocked(local))) throw new Error('Invalid device or reserved port.')
    const entry: CliForward = { host, port, local: 0, requests: 0, log: [], expiresAt: Date.now() + minutes * 60000 }
    const live = () => this.active.has(entry) && allowed() && Date.now() < entry.expiresAt
    const route = new Route(
      async () => {
        if (!live()) throw new Error('Forward closed.')
        return this.opts.open(host)
      },
      60000,
      {
        port,
        authorize: async (req, res, password) => {
          record(entry, req, res)
          if (!validHost(req, entry.local)) return 400
          if (!sameToken(req.headers.authorization, 'Basic ' + Buffer.from('pitter:' + password).toString('base64')))
            return 407
          if (!live() || !(await (this.opts.owner ?? sameOwner)(req.socket)) || !live()) return 403
          return 200
        },
      },
    )
    try {
      await route.listen(local ?? port)
    } catch (e) {
      if (local || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e
      await route.listen()
    }
    entry.local = route.proxy.port
    if (!allowed() || this.opts.blocked(entry.local)) {
      await route.close()
      throw new Error('Forward unavailable.')
    }
    const { promise: ended, resolve } = Promise.withResolvers<void>()
    const stop = async () => {
      if (!this.active.delete(entry)) return ended
      clearTimeout(timer)
      await route.close()
      resolve()
    }
    const timer = setTimeout(() => void stop(), entry.expiresAt - Date.now())
    this.active.set(entry, stop)
    const url = `http://pitter:${route.proxy.password}@127.0.0.1:${entry.local}/`
    return { first: { ...entry, url }, stop, ended }
  }
}

function validHost(req: IncomingMessage, local: number) {
  const host = req.headers.host
  return (
    req.headersDistinct.host?.length === 1 &&
    (host === '127.0.0.1:' + local ||
      host === 'localhost:' + local ||
      (local === 80 && (host === '127.0.0.1' || host === 'localhost'))) &&
    /^\/(?![/\\])/.test(req.url ?? '')
  )
}

function record(entry: CliForward, req: IncomingMessage, res: ServerResponse) {
  entry.requests++
  const at = Date.now()
  res.once('close', () => {
    entry.log.push({ at, method: req.method ?? '', status: res.writableFinished ? res.statusCode : 499 })
    if (entry.log.length > 100) entry.log.shift()
  })
}
