import { createServer, type IncomingMessage, type RequestListener } from 'node:http'
import type { Duplex } from 'node:stream'
import { httpTimeouts } from '../shared/http-timeouts.js'

export function externalServer(
  port: () => number,
  origins: () => string[],
  serve: RequestListener,
  upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
) {
  const acceptsHost = (req: IncomingMessage) => {
    const host = req.headers.host?.toLowerCase()
    if (!host || req.headersDistinct.host?.length !== 1) return false
    // A tunnel can forward its public Host or rewrite it to the local listener.
    const bound = port()
    if (host === `127.0.0.1:${bound}` || host === `localhost:${bound}`) return true
    return origins().some((origin) => {
      const url = URL.parse(origin)
      if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return false
      const defaultPort = url.protocol === 'https:' ? '443' : '80'
      return host === url.host || (!url.port && host === `${url.hostname}:${defaultPort}`)
    })
  }
  const server = createServer(httpTimeouts, (req, res) => {
    if (!acceptsHost(req)) {
      res.writeHead(421).end()
      return
    }
    serve(req, res)
  })
  server.on('upgrade', (req, socket, head) => {
    if (!acceptsHost(req)) {
      socket.destroy()
      return
    }
    upgrade(req, socket, head)
  })
  return server
}
