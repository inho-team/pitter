import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPitterServer } from '../src/index.js'
import { TOKEN } from './helpers.js'
import { cleanup } from './cli-fixture.js'
import { randomUUID } from 'node:crypto'
import { localIdentity } from '../src/hosts/local-identity.js'
import { openStore } from '../src/storage/store.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { LocalSessions } from '../src/agents/local-session.js'
import type { LocalProvider } from '../src/agents/local-provider.js'

export async function served(requestId: string, run?: LocalProvider['run']) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-tasks-'))
  const project = join(dir, 'project')
  mkdirSync(project)
  const store = openStore(dir)
  const { id: hostId } = localIdentity(store)
  const projects = new LocalProjects(store, () => {})
  const { worktree: worktreeId } = await projects.register(project)
  const gate = Promise.withResolvers<string>()
  const sent: { id: string; text: string }[] = []
  const providers: LocalProvider[] = [
    {
      id: 'codex',
      available: async () => true,
      run: async (t) => {
        t.connected(t.sessionId)
        t.started(randomUUID())
        sent.push({ id: t.sessionId, text: t.text })
        if (run) return run(t)
        const answer = t.sessionId === 'krill-' + requestId ? await gate.promise : 'Received'
        t.item({ kind: 'assistant', id: 'reply', revision: 1, text: answer })
      },
    },
  ]
  const sessions = new LocalSessions({ store, providers, resolve: (_, id) => projects.root(id) })
  for (const sessionId of ['me', 'you'])
    await sessions.ensureAutomation({ hostId, worktreeId, agent: 'codex', sessionId })
  sessions.dispose()
  store.close()
  const server = await startPitterServer({
    dataDir: dir,
    sessionToken: TOKEN,
    port: 0,
    cliPort: 0,
    externalPort: 0,
    tailscale: null,
    localProviders: providers,
    log: () => {},
  })
  cleanup.push(async () => {
    gate.resolve('finished')
    await server.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { token, url } = JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8')) as { token: string; url: string }
  const ask = async (method: string, path: string, body?: unknown, o: { signal?: AbortSignal; base?: string } = {}) => {
    const r = await fetch(`${o.base ?? url}/cli/v1${path}`, {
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
  return { server, sent, ask, api, finish: gate.resolve, worktreeId, project }
}
