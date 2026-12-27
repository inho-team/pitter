import type { ServerMessage } from '@pitter/protocol'
import { onTestFinished } from 'vitest'
import WebSocket from 'ws'
import { ticketUrl } from './socket-ticket.js'
import { startTestServer } from './helpers.js'

export async function open(over: Parameters<typeof startTestServer>[0] = {}) {
  const t = await startTestServer(over)
  onTestFinished(t.server.close)
  const res = await fetch(`${t.server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
  })
  const hostId = ((await res.json()) as { id: string }).id
  const ws = new WebSocket(await ticketUrl(`${t.server.url.replace('http', 'ws')}/api/v1/ws`), {
    headers: { origin: t.server.url },
  })
  const got: ServerMessage[] = []
  ws.on('message', (m) => got.push(JSON.parse(String(m)) as ServerMessage))
  await new Promise((r) => ws.once('open', r))
  const until = async (pred: (m: ServerMessage) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const m = got.find(pred)
      if (m) return m
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error(`no message came: ${JSON.stringify(got.map((m) => m.type))}`)
  }
  return { ...t, ws, got, until, hostId, send: (m: object) => ws.send(JSON.stringify({ v: 1, ...m })) }
}
