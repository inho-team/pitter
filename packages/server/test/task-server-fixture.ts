import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPitterServer } from '../src/index.js'
import { TOKEN } from './helpers.js'
import { agent, cleanup, fakeDeps } from './cli-fixture.js'

/** The real server. The state and the answer of the side that took the work are changed from outside. */
export async function served(requestId: string) {
  const me = agent({ sessionId: 'me' })
  const kid = agent({ sessionId: `krill-${requestId}`, status: 'working' })
  const sent: { id: string; text: string }[] = []
  const state = { answer: '' }
  const dir = mkdtempSync(join(tmpdir(), 'krill-tasks-'))
  const base = fakeDeps([{ name: 'mac', local: true, agents: [me, kid] }])
  const server = await startPitterServer({
    dataDir: dir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    orca: {
      ...base,
      localPairingCode: async () => '0',
      sendToAgent: async (_c, a) => {
        sent.push(a)
        return { sessionId: a.id, delivery: 'queued' }
      },
      waitForAgent: async () => ({ status: 'done', outcome: 'success', shared: false }),
      readAgent: async () => ({
        kind: 'chat',
        limited: false,
        entries: [{ kind: 'message', role: 'assistant', text: state.answer, shortened: false }],
      }),
    },
    log: () => {},
  })
  cleanup.push(() => server.close())
  const { token } = JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8')) as { token: string }
  const ask = async (method: string, path: string, body?: unknown, o: { signal?: AbortSignal; base?: string } = {}) => {
    const r = await fetch(`${o.base ?? server.url}/cli/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(o.signal ? { signal: o.signal } : {}),
    })
    const text = await r.text()
    return { status: r.status, body: (text.startsWith('{') ? JSON.parse(text) : {}) as Record<string, unknown> }
  }
  const api = (method: string, path: string, body?: unknown) =>
    fetch(`${server.url}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }).then((r) => r.json())
  const finish = (answer: string) => {
    state.answer = answer
    kid.status = 'idle'
    kid.updatedAt++
  }
  return { server, sent, kid, ask, api, finish }
}
