import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { onTestFinished } from 'vitest'
import WebSocket, { WebSocketServer } from 'ws'

/** A daemon that accepts the connection but does not answer until told to. */
export async function slowDaemon() {
  const http = createServer()
  const wss = new WebSocketServer({ noServer: true })
  const tries: { accept(): Promise<WebSocket>; refuse(status: number): void; gone: boolean }[] = []
  http.on('upgrade', (req, socket, head) => {
    const entry = {
      accept: () => new Promise<WebSocket>((ok) => wss.handleUpgrade(req, socket, head, ok)),
      refuse: (status: number) => void socket.end(`HTTP/1.1 ${status} X\r\nContent-Length: 0\r\n\r\n`),
      gone: false,
    }
    socket.on('error', () => undefined)
    // A socket of an http server gets only end when the other side disconnects. Without reading, it does not notice that either.
    for (const end of ['end', 'close']) socket.on(end, () => (entry.gone = true))
    socket.resume()
    tries.push(entry)
  })
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok))
  onTestFinished(() => {
    for (const c of wss.clients) c.terminate()
    http.closeAllConnections()
    http.close()
  })
  const open = () => new WebSocket(`ws://127.0.0.1:${(http.address() as AddressInfo).port}`)
  return { open, tries }
}
