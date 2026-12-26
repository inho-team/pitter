import { realpath } from 'node:fs/promises'
import { callOrca, type OrcaConnection } from '@pitter/orca-client'
import { needsForce, type RemovalCheck, type TidyCandidate } from '@pitter/protocol'
import * as z from 'zod'
import { contains } from '../callers/cli-paths.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { WorktreeService } from '../git/worktree-service.js'

export const Sweep = z.strictObject({
  host: z.string().min(1),
  cwd: z.string().min(1),
  repos: z.array(z.string().min(1)),
  days: z.number().int().nonnegative(),
  apply: z.boolean(),
  only: z.strictObject({ id: z.string(), head: z.string().min(1) }).optional(),
})
type Input = z.infer<typeof Sweep>
const Detected = z.object({
  authoritative: z.literal(true),
  source: z.literal('git'),
  repoId: z.string(),
  worktrees: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      branch: z.string(),
      ownership: z.string(),
      isPinned: z.boolean().optional(),
      isMainWorktree: z.boolean(),
      lastActivityAt: z.number().optional(),
      createdAt: z.number().optional(),
      locked: z.boolean().optional(),
      prunable: z.boolean().optional(),
      removing: z.boolean().optional(),
      instanceId: z.string().optional(),
      head: z.string().min(1),
    }),
  ),
})
type Item = z.infer<typeof Detected>['worktrees'][number]
async function detected(conn: OrcaConnection, repo: string) {
  const result = await callOrca(conn, 'worktree.detectedList', { repo: 'id:' + repo }, Detected)
  if (result.repoId !== repo) throw new Error('Repository changed.')
  return result.worktrees
}

export function keep(w: Item, merged: TidyCandidate[], days: number) {
  if (w.isMainWorktree) return 'main'
  if (w.prunable || w.removing) return 'missing or being removed'
  if (w.isPinned || w.locked) return 'pinned or locked'
  if (w.ownership !== 'orca-managed') return 'external or unknown owner'
  if (days && Math.max(w.lastActivityAt ?? 0, w.createdAt ?? 0) <= 0) return 'unknown age'
  if (days && Date.now() - Math.max(w.lastActivityAt ?? 0, w.createdAt ?? 0) < days * 86400000) return 'recent activity'
  if (!merged.some((m) => m.worktreeId === w.id && m.branch === w.branch.replace(/^refs\/heads\//, '')))
    return 'not confirmed merged and safe by orca'
  return undefined
}
export function unsafe(check: RemovalCheck, branch: string) {
  if (!check.branch || check.branch !== branch.replace(/^refs\/heads\//, '')) return 'detached or changed branch'
  if (check.terminals) return 'open terminal'
  if (needsForce(check, true, true)) return 'dirty or incomplete'
  return undefined
}

export async function sweep(
  hosts: HostsService,
  service: WorktreeService,
  q: Input,
  scan = detected,
  approve: (workspace: { hostId: string; worktreeId: string }, impact: string) => Promise<boolean> = async () => false,
) {
  const conn = hosts.connection(q.host)
  const local = hosts.summaries().some((h) => h.id === q.host && h.isLocal)
  const cwd = await realpath(q.cwd)
  const { repos, worktrees, truncated } = await hosts.worktrees(q.host)
  if (truncated) throw new Error('Incomplete worktree list.')
  const merged = await service.merged(q.host).catch(() => [])
  const rows = []
  const expected = q.only?.head
  const selected = repos.filter(
    (repo) => !repo.hidden && !repo.folderOnly && (!q.repos.length || q.repos.includes(repo.path)),
  )
  for (const repo of selected) {
    const list = worktrees.filter((w) => w.repoId === repo.id && (!q.only || q.only.id === w.id))
    if (!list.length) continue
    const catalog = await scan(conn, repo.id).catch(() => [])
    for (const w of list) {
      const row = { host: q.host, id: w.id, path: w.path }
      const held = (reason: string) => ({ ...row, action: 'KEEP', reason })
      try {
        const early = await protectedPath(local, w, cwd)
        if (early) {
          rows.push({ ...row, ...early })
          continue
        }
        const item = catalog.find((x) => x.id === w.id && x.path === w.path)
        if (!item) {
          rows.push(held('unconfirmed ownership'))
          continue
        }
        const reason = keep(item, merged, q.days)
        if (reason) {
          rows.push(held(reason))
          continue
        }
        const check = await service.checkRemoval(q.host, w.id)
        const risk = sweepRisk(expected, item, check)
        if (risk || !(await service.sweepReady(q.host, w.id, item.head))) {
          rows.push(held(risk ?? 'active session or unknown state'))
          continue
        }
        if (!q.apply) {
          rows.push({ ...row, action: 'SWEEP', reason: 'clean and merged' })
          continue
        }
        if (
          !(await approve(
            { hostId: q.host, worktreeId: w.id },
            JSON.stringify({ path: w.path, branch: item.branch, head: item.head }),
          ))
        ) {
          rows.push(held('approval required'))
          continue
        }
        const current = (await scan(conn, repo.id)).find(
          (x) =>
            x.id === w.id &&
            x.path === w.path &&
            x.branch === item.branch &&
            x.head === item.head &&
            x.instanceId === item.instanceId,
        )
        if (!current || keep(current, await service.merged(q.host), q.days)) {
          rows.push(held('eligibility changed'))
          continue
        }
        const result = await service.remove(
          q.host,
          { worktree: w.id, token: check.token, merged: true, deleteBranch: true, force: false },
          { head: item.head },
        )
        rows.push({ ...row, action: 'SWEEP', reason: result.state, result })
      } catch (e) {
        rows.push({ ...row, action: 'UNKNOWN', reason: e instanceof Error ? e.message : 'unconfirmed result' })
      }
    }
  }
  return { rows }
}

async function protectedPath(local: boolean, w: { path: string; isMain: boolean; pinned?: boolean }, cwd: string) {
  if (w.isMain || w.pinned) return { action: 'KEEP', reason: w.isMain ? 'main' : 'pinned' }
  if (!local) return
  const path = await realpath(w.path).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null
    throw e
  })
  if (!path) return { action: 'PRUNE', reason: 'missing path' }
  if (contains(path, cwd)) return { action: 'KEEP', reason: 'current worktree' }
}

function sweepRisk(expected: string | undefined, item: Item, check: RemovalCheck) {
  return expected && expected !== item.head ? 'different commit' : unsafe(check, item.branch)
}
