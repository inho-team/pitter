import { createHash, randomUUID } from 'node:crypto'
import {
  deletePastSession,
  historyPanes,
  listPastSessions,
  type HistoryRow,
  type OrcaConnection,
} from '@pitter/orca-client'
import { PastSessionRequest, resumeArgv, type PastSession, type PastSessionResult } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { WsOptions } from './ws-options.js'

type Services = {
  hosts: Pick<WsOptions['hosts'], 'worktrees' | 'connection' | 'capabilities' | 'openAgents' | 'router'>
  watcher: Pick<WsOptions['watcher'], 'find' | 'ready' | 'reconcile'>
  deps: Pick<WsOptions['deps'], 'listTerminals' | 'createTerminal'>
  terminals: { resume: Pick<WsOptions['terminals']['resume'], 'remember'> }
}
type Live = Extract<PastSessionResult, { action: 'chat' | 'terminal' }> | 'unknown' | undefined
const rpc = { listPastSessions, deletePastSession, historyPanes }
const changing = new Set<string>()
const pairings = new WeakMap<OrcaConnection, string>()

// Bind actions to the pairing and exact transcript the user saw. Never accept a path or provider ID from the UI.
function identity(conn: OrcaConnection, request: PastSessionRequest, row: HistoryRow) {
  const salt = pairings.get(conn) ?? randomUUID()
  pairings.set(conn, salt)
  const { hostId, worktreeId } = request
  return createHash('sha256')
    .update(
      JSON.stringify([
        salt,
        hostId,
        worktreeId,
        row.agent,
        row.sessionId,
        row.filePath,
        row.structuredSession?.sessionId,
      ]),
    )
    .digest('hex')
}

async function visiblePath({ hosts }: Services, { hostId, worktreeId }: PastSessionRequest) {
  const { repos, worktrees } = await hosts.worktrees(hostId)
  const w = worktrees.find((w) => w.id === worktreeId)
  if (!w || w.remote || !repos.some((r) => r.id === w.repoId && !r.hidden && !r.remote)) return
  if (worktrees.some((other) => other !== w && other.path === w.path)) return
  return w.path
}

async function liveSessions(opts: Services, request: PastSessionRequest, conn: OrcaConnection, api: typeof rpc) {
  const { hostId, worktreeId } = request
  const { agents, truncated } = await opts.hosts.openAgents(hostId)
  if (
    agents.some(
      (a) => a.kind === 'chat' && a.worktreeId === worktreeId && a.sessionId && !opts.watcher.find(hostId, a.sessionId),
    )
  )
    await opts.watcher.reconcile(hostId)
  const terminals = agents.filter((a) => a.kind === 'terminal' && a.worktreeId === worktreeId)
  const panes = terminals.length ? await api.historyPanes(conn, worktreeId) : []
  const handles = terminals.length ? await opts.deps.listTerminals(conn) : []
  const uncertain = truncated || !opts.watcher.ready(hostId) || terminals.some((t) => !t.agent)
  return (row: HistoryRow): Live => {
    const sessionId = row.structuredSession?.sessionId
    if (sessionId) {
      const chat = opts.watcher.find(hostId, sessionId)
      if (chat && chat.agent === row.agent && chat.worktreeId === worktreeId && chat.status !== 'unknown')
        return { action: 'chat', sessionId }
      if (chat || agents.some((a) => a.sessionId === sessionId)) return 'unknown'
    }
    const matches = panes.filter((p) => p.id === row.sessionId && p.agent === row.agent)
    const pane = matches[0]
    if (pane) {
      const found = handles.filter((t) => t.live && t.worktreeId === worktreeId && t.paneKey === pane.key)
      return matches.length === 1 && found.length === 1
        ? { action: 'terminal', terminalId: found[0]!.handle }
        : 'unknown'
    }
    if (uncertain || terminals.some((t) => t.agent === row.agent && !panes.some((p) => p.key === t.paneKey)))
      return 'unknown'
  }
}

function supportedResume(row: HistoryRow) {
  if (!row.resumeCommand || row.messageCount <= 0 || row.accountHome || row.codexHome || row.accountWslDistro) return
  const argv = resumeArgv(row.agent, row.sessionId)
  if (!argv) return
  // Accept Orca's optional working-directory prefix and quoted ID, never an override or a different target.
  const command = row.resumeCommand.split(' && ').at(-1)?.trim()
  const [agent, flag, id] = argv
  if ([id, "'" + id + "'", '"' + id + '"'].some((arg) => command === [agent, flag, arg].join(' '))) return argv
}

function describe(row: HistoryRow, id: string, live: Live, canDelete: boolean) {
  // Only a fixed, validated tuple can reach the shell. The host's command may include cd, env or arbitrary text.
  const argv = supportedResume(row)
  const summary: PastSession = {
    id,
    agent: row.agent,
    title: row.title.slice(0, 160) || row.agent,
    updatedAt: row.updatedAt || row.modifiedAt,
    action: live === 'unknown' ? 'unknown' : live ? 'attach' : argv ? 'resume' : 'unavailable',
    deletable: canDelete && !live && !row.structuredSession && (row.agent === 'claude' || row.agent === 'codex'),
  }
  return { row, summary, live, argv }
}

async function history(
  opts: Services,
  request: PastSessionRequest,
  api: typeof rpc,
): Promise<PastSessionResult | undefined> {
  const { hostId, worktreeId, action } = request
  const { hosts } = opts
  const allowed = () => hosts.capabilities(hostId).includes('aiVault.v1')
  if (!allowed()) return
  const conn = hosts.connection(hostId)
  const current = () => allowed() && hosts.connection(hostId) === conn
  const path = await visiblePath(opts, request)
  if (!path || !current()) return
  const rows = await api.listPastSessions(conn, path, action !== 'list')
  if (!current()) return
  const find = await liveSessions(opts, request, conn, api)
  if (path !== (await visiblePath(opts, request)) || !current()) return
  const canDelete = hosts.capabilities(hostId).includes('aiVault.delete-session.v1')
  const items = rows
    .filter((r) => r.cwd === path && (!r.structuredSession || r.structuredSession.workspaceId === worktreeId))
    .map((row) => describe(row, identity(conn, request, row), find(row), canDelete))
  if (action === 'list') return { action, sessions: items.map((i) => i.summary) }
  const matches = items.filter((i) => i.summary.id === request.id)
  const item = matches[0]
  if (!item || matches.length !== 1) return
  const { row, summary, live, argv } = item
  if (action === 'delete') {
    if (summary.deletable && (await api.deletePastSession(conn, row))) return { action: 'deleted' }
    return
  }
  if (action === 'attach') return live === 'unknown' ? undefined : live
  if (!argv || live) return
  hosts.router?.check(hostId, row.structuredSession?.sessionId ?? row.sessionId, row.agent)
  const { handle } = await opts.deps.createTerminal(conn, worktreeId, row.agent, argv.join(' '))
  opts.terminals.resume.remember(hostId, handle, worktreeId, row.agent, row.sessionId)
  return { action: 'terminal', terminalId: handle }
}

export function mountPastSessions(app: Hono, opts: Services, api = rpc) {
  app.post('/api/v1/past-sessions', async (c) => {
    c.header('Cache-Control', 'no-store')
    const request = PastSessionRequest.safeParse(await c.req.json().catch(() => null))
    if (!request.success) return c.json({ code: 'bad_request', message: 'Invalid history request.' }, 400)
    // RPC errors can contain private paths and previews.
    const action = request.data
    const key = action.action === 'delete' || action.action === 'resume' ? action.id : undefined
    if (key && changing.has(key)) return c.json({ code: 'conflict', message: 'Session is busy.' }, 409)
    if (key) changing.add(key)
    const result = await history(opts, action, api)
      .catch(() => undefined)
      .finally(() => {
        if (key) changing.delete(key)
      })
    return result ? c.json(result) : c.json({ code: 'forbidden', message: 'Session history unavailable.' }, 403)
  })
}
