import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssistantAccess, AssistantConnectionAdded } from '@pitter/protocol'
import { startPitterServer } from '../src/index.js'
import type { TailscaleExec } from '../src/remote/tailscale.js'
import { localIdentity } from '../src/hosts/local-identity.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'
import { fixture } from './project-fixture.js'
import { cleanup } from './cli-fixture.js'
import { TOKEN } from './helpers.js'

export const ADDRESS = 'https://mac.tail1.ts.net'
export const SITE = 'mac.tail1.ts.net:443'
export const API = '/api/v1/assistant-connections'
type Config = { TCP?: object; Web?: object; AllowFunnel?: object; Foreground?: object }
export const proxy = (target: string, open = true, port = 443): Config => ({
  TCP: { [port]: { HTTPS: true } },
  Web: { [`mac.tail1.ts.net:${port}`]: { Handlers: { '/': { Proxy: target } } } },
  ...(open ? { AllowFunnel: { [`mac.tail1.ts.net:${port}`]: true } } : {}),
})

/** Behaves like the tailscale CLI, with a configuration of its own. */
export function fakeTailscale() {
  const t = {
    config: {} as Config,
    state: 'Running',
    allowed: true,
    changes: [] as string[][],
    exec: (async (args) => {
      if (args[0] === 'status') return JSON.stringify({ BackendState: t.state, Self: { DNSName: 'mac.tail1.ts.net.' } })
      if (args[1] === 'status') return JSON.stringify(t.config)
      t.changes.push(args)
      if (args.at(-1) === 'off') t.config = {}
      else if (t.allowed) t.config = proxy(args.at(-1)!)
      else throw new Error('Funnel is not enabled on your tailnet.')
      return ''
    }) as TailscaleExec,
  }
  return t
}

export async function start(o: { tailscale?: ReturnType<typeof fakeTailscale>; dataDir?: string; port?: number } = {}) {
  const ts = o.tailscale ?? fakeTailscale()
  const dataDir = o.dataDir ?? mkdtempSync(join(tmpdir(), 'pitter-door-'))
  const project = await fixture()
  const store = openStore(dataDir)
  const { id: hostId } = localIdentity(store)
  const { worktree: worktreeId } = await new LocalProjects(store, () => {})
    .register(project.path)
    .finally(() => store.close())
  const logs: string[] = []
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    cliPort: 0,
    assistantPort: o.port ?? 0,
    assistantRetryMs: 20,
    log: (l) => logs.push(l),
    tailscale: ts.exec,
  })
  let closed: Promise<void> | undefined
  const stop = () => (closed ??= server.close())
  cleanup.push(stop)
  const ui = async <T>(method: string, path: string, body?: unknown) => {
    const r = await fetch(server.url + path, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json()) as T }
  }
  const access = async () => (await ui<AssistantAccess>('GET', API)).body
  const enable = (enabled = true) => ui<AssistantAccess>('PATCH', API, { enabled })
  const add = async (service = 'pickle') => {
    const input = { service, name: service, hostId, worktreeId }
    return (await ui<AssistantConnectionAdded>('POST', API, input)).body
  }
  /** What the internet would reach. */
  const base = () =>
    (ts.config.Web as Record<string, { Handlers: { '/': { Proxy: string } } }>)[SITE]!.Handlers['/'].Proxy
  const call = (path: string, init: RequestInit = {}, token?: string) =>
    fetch(base() + path, {
      redirect: 'manual',
      ...init,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers },
    })
  return { ts, dataDir, logs, stop, ui, access, enable, add, base, call }
}
