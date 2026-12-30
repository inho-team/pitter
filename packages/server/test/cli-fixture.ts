import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentSummary, HostSummary } from '@pitter/protocol'
import { LocalSessions } from '../src/agents/local-session.js'
import type { LocalSessionPort } from '../src/hosts/local-session-port.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import type { CliHere } from '@pitter/protocol'
import { afterEach } from 'vitest'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { CliLookup } from '../src/callers/cli-lookup.js'
import { LookupError } from '../src/shared/errors.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'

type Inventory = Awaited<ReturnType<HostsService['worktrees']>>
type Project = Inventory['repos'][number]
type Checkout = Inventory['worktrees'][number]
type Terminal = { handle: string; worktreeId: string; title: string; live: boolean }

export const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f()
})

export const agent = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  sessionId: 's1',
  hostId: 'local',
  agent: 'claude',
  status: 'working',
  worktreeId: 'r1::/p/krill',
  title: 'Title',
  lastMessage: 'secret answer',
  updatedAt: 1,
  ...over,
})
export const repo = (over: Partial<Project> = {}): Project => ({
  id: 'r1',
  name: 'krill',
  path: '/p/krill',
  hidden: false,
  worktreeBaseRef: 'main',
  ...over,
})
export const wt = (path: string, over: Partial<Checkout> = {}): Checkout => ({
  id: `r1::${path}`,
  repoId: 'r1',
  branch: 'main',
  displayName: 'krill',
  head: '',
  locked: false,
  path,
  isMain: false,
  ...over,
})

export const term = (handle: string, over: Partial<Terminal> = {}): Terminal => ({
  handle,
  worktreeId: 'r1::/p/krill',
  title: 'zsh',
  live: true,
  ...over,
})

export type Fake = {
  name: string
  local?: boolean
  state?: HostSummary['state']
  agents?: AgentSummary[] | (() => Promise<never>)
  repos?: Project[]
  worktrees?: Checkout[]
  terminals?: Terminal[]
  truncated?: boolean
  root?: (id: string) => Promise<string>
}

export async function rig(list: Fake[], timeoutMs?: number, over: Partial<LocalSessionPort> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-lookup-'))
  const store = openStore(dir)
  const logs: string[] = []
  const ids = list.map((_, i) => 'device-' + i)
  const log = (line: string) => logs.push(line)
  const hosts = new HostsService(store, log)
  const projects = list.map(() => new LocalProjects(store, () => {}))
  const at = (id: string) => list[ids.indexOf(id)]!
  const sessions: LocalSessionPort = new LocalSessions({
    store,
    providers: [],
    resolve: (h, id) => projects[ids.indexOf(h)]!.root(id),
  })
  const opened = new Map<string, AgentSummary[]>()
  sessions.list = (hostId) => {
    const items = at(hostId).agents ?? []
    if (typeof items === 'function') throw new Error('Unavailable')
    return [...items, ...(opened.get(hostId) ?? [])].map((s) => ({ ...s, hostId }))
  }
  sessions.available = async () => ['claude', 'codex', 'pi']
  sessions.ensureAutomation = async (a) => {
    const known = sessions.list(a.hostId).find((x) => x.sessionId === a.sessionId)
    if (known) return known
    const chat = agent({ ...a, status: 'idle' })
    opened.set(a.hostId, [...(opened.get(a.hostId) ?? []), chat])
    return chat
  }
  sessions.snapshot = (hostId, sessionId) => {
    const chat = sessions.list(hostId).find((s) => s.sessionId === sessionId)
    if (!chat) throw new Error('Unknown session')
    return { type: 'agent.snapshot', v: 1, hostId, sessionId, working: chat.status === 'working', items: [] }
  }
  sessions.submitAutomation = async ({ sessionId }) => ({ sessionId, status: 'submitted' })
  Object.assign(sessions, over)
  hosts.localSessions = sessions
  hosts.summaries = () =>
    list.map((h, i) => ({ id: ids[i]!, name: h.name, state: h.state ?? 'connected', isLocal: h.local ?? false }))
  hosts.localProjects = (id) => projects[ids.indexOf(id)]
  hosts.worktrees = async (id) => ({
    repos: at(id).repos ?? [repo()],
    worktrees: at(id).worktrees ?? [wt('/p/krill', { isMain: true })],
    truncated: at(id).truncated ?? false,
  })
  hosts.agentRoot = async (id, sid) => at(id).root?.(sid) ?? sid
  cleanup.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => store.close(),
    () => sessions.dispose(),
  )
  return { lookup: new CliLookup(hosts, log, timeoutMs), hosts, sessions, projects, ids, logs, store, dir }
}

/** The folder of the caller. It has no links and is not a linked worktree. */
export const at = (cwd: string, over: Partial<CliHere> = {}): CliHere => ({ cwd, real: cwd, ...over })
/** A caller from another device. */
export const from = (hostId: string, everywhere = false): CliCaller => ({ hostId, local: false, everywhere })

/** The status and text of a failed lookup. */
export async function failure(p: Promise<unknown>) {
  const e = await p.then(
    () => undefined,
    (x: unknown) => x,
  )
  if (!(e instanceof LookupError)) throw new Error('Expected a lookup failure.', { cause: e })
  return { status: e.status, message: e.message }
}

export const down = 'disconnected' as const
