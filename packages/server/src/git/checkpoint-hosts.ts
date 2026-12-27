import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { prepareTurn, type OrcaConnection } from '../orca/client.js'
import { CheckpointRequest } from '@pitter/protocol'
import type { Hono } from 'hono'
import { HostsService } from '../hosts/hosts-service.js'
import type { DaemonLinks } from '../hosts/daemon-links.js'
import type { Store } from '../storage/store.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { Checkpoints, empty } from './checkpoints.js'

const journals = new WeakMap<HostsService, Checkpoints>()

export async function locate(hosts: HostsService, hostId: string, worktree: string) {
  if (!hosts.summaries().some((h) => h.isLocal && h.id === hostId)) return
  const { repos, worktrees, truncated } = await hosts.worktrees(hostId)
  const trees = worktrees.filter((w) => w.id === worktree)
  const tree = trees[0]
  if (truncated || trees.length !== 1 || !tree || tree.remote || !isAbsolute(tree.path)) return
  const owners = repos.filter((r) => r.id === tree.repoId)
  const repo = owners[0]
  if (owners.length !== 1 || !repo || repo.hidden || repo.folderOnly || repo.remote) return
  return { hostId, worktree, root: realpathSync(tree.path) }
}

export function checkpointHosts(
  store: Store,
  deps: OrcaDeps,
  log: (line: string) => void,
  daemons: DaemonLinks | undefined,
  dir: string,
) {
  const checkpoints = new Checkpoints(dir)
  const hosts = new HostsService(store, deps, log, undefined, daemons)
  journals.set(hosts, checkpoints)
  const { createAgentSession, sendAgentMessage, sendToAgent } = deps
  const local = (conn: OrcaConnection) => hosts.summaries().find((h) => h.isLocal && hosts.connection(h.id) === conn)
  async function capture(conn: OrcaConnection, turn: { sessionId: string; turnId: string }, tree?: string) {
    try {
      const host = local(conn)
      if (!host) return
      const worktree =
        tree ?? (await hosts.openAgents(host.id)).agents.find((a) => a.sessionId === turn.sessionId)?.worktreeId
      if (!worktree) return
      const place = await locate(hosts, host.id, worktree)
      if (!place) return
      const result = await checkpoints.run(place, { action: 'create', worktree }, async () => false, {
        sessionId: turn.sessionId,
        turnId: turn.turnId,
      })
      if (result.error) log('Checkpoint skipped: ' + result.error)
    } catch {
      log('Checkpoint unavailable before agent dispatch.')
    }
  }
  deps.createAgentSession = async (conn, args) => {
    if (!local(conn)) return createAgentSession(conn, args)
    const turn = prepareTurn()
    await capture(conn, turn, args.worktreeId)
    return createAgentSession(conn, args, turn)
  }
  deps.sendAgentMessage = async (...args) => {
    const [conn, sessionId, fence, text, images, how] = args
    const host = local(conn)
    if (!host) return sendAgentMessage(...args)
    const turn = prepareTurn(sessionId)
    await capture(conn, turn)
    return checkpoints.send(host.id, sessionId, text, (message) =>
      sendAgentMessage(conn, sessionId, fence, message, images, how, turn),
    )
  }
  deps.sendToAgent = async (conn, args) => {
    const host = local(conn)
    if (!host) return sendToAgent(conn, args)
    await capture(conn, { sessionId: args.id, turnId: args.requestId })
    return checkpoints.send(host.id, args.id, args.text, (text) => sendToAgent(conn, { ...args, text }))
  }
  return hosts
}

export function mountCheckpoints(app: Hono, hosts: HostsService) {
  app.post('/api/v1/hosts/:id/git/checkpoints', async (c) => {
    c.header('Cache-Control', 'no-store')
    const body = CheckpointRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json(empty('unsupported'), 400)
    const hostId = c.req.param('id')
    const { worktree } = body.data
    try {
      const place = await locate(hosts, hostId, worktree)
      const journal = journals.get(hosts)
      if (!place || !journal) return c.json(empty('unsupported'))
      return c.json(
        await journal.run(place, body.data, async (sessions) => {
          const { agents, truncated } = await hosts.openAgents(hostId)
          for (const a of agents)
            if (a.sessionId && a.worktreeId === worktree)
              sessions.set(a.sessionId, Math.max(a.updatedAt, sessions.get(a.sessionId) ?? 0))
          return truncated || agents.some((a) => a.worktreeId === worktree && a.status !== 'idle')
        }),
      )
    } catch {
      return c.json(empty('failed'))
    }
  })
}
