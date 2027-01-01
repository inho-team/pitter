import { realpathSync } from '../diagnostics/sync-fs.js'
import { isAbsolute } from 'node:path'
import { CheckpointRequest } from '@pitter/protocol'
import type { Hono } from 'hono'
import { Checkpoints, empty } from './checkpoints.js'

type HostsService = {
  summaries(): { id: string; isLocal?: boolean }[]
  worktrees(id: string): Promise<{
    repos: { id: string; hidden?: boolean; folderOnly?: boolean; remote?: unknown }[]
    worktrees: { id: string; repoId: string; remote?: unknown; path: string }[]
    truncated: boolean
  }>
  openAgents(id: string): Promise<{
    agents: { sessionId?: string | null; worktreeId?: string; status: string; updatedAt: number }[]
    truncated: boolean
  }>
}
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

export function checkpointHosts(hosts: HostsService, log: (line: string) => void, dir: string) {
  const checkpoints = new Checkpoints(dir)
  journals.set(hosts, checkpoints)
  return async function checkpoint<T>(
    turn: { hostId: string; worktreeId: string; sessionId: string; turnId: string },
    text: string,
    dispatch: (text: string) => Promise<T>,
  ) {
    const { hostId, worktreeId: worktree, sessionId, turnId } = turn
    try {
      const place = await locate(hosts, hostId, worktree)
      if (place) {
        const result = await checkpoints.run(place, { action: 'create', worktree }, async () => false, {
          sessionId,
          turnId,
        })
        if (result.error) log('Checkpoint skipped: ' + result.error)
      }
    } catch {
      log('Checkpoint unavailable before agent dispatch.')
    }
    return checkpoints.send(hostId, sessionId, text, dispatch)
  }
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
