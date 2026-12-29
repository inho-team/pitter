import { realpath } from 'node:fs/promises'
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
type Item = Awaited<ReturnType<HostsService['worktrees']>>['worktrees'][number]

export function keep(w: Item, merged: TidyCandidate[], days: number) {
  if (w.isMain) return 'main'
  if (w.pinned || w.locked) return 'pinned or locked'
  if (!w.created) return 'external or unknown owner'
  if (days && (w.lastActive ?? 0) <= 0) return 'unknown age'
  if (days && Date.now() - (w.lastActive ?? 0) < days * 86400000) return 'recent activity'
  if (!merged.some((m) => m.worktreeId === w.id && m.branch === w.branch.replace(/^refs\/heads\//, '')))
    return 'not confirmed merged and safe'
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
  approve: (workspace: { hostId: string; worktreeId: string }, impact: string) => Promise<boolean> = async () => false,
) {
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
    for (const w of list) {
      const row = { host: q.host, id: w.id, path: w.path }
      const held = (reason: string) => ({ ...row, action: 'KEEP', reason })
      try {
        const early = await protectedPath(local, w, cwd)
        if (early) {
          rows.push({ ...row, ...early })
          continue
        }
        const reason = keep(w, merged, q.days)
        if (reason) {
          rows.push(held(reason))
          continue
        }
        const check = await service.checkRemoval(q.host, w.id)
        const risk = sweepRisk(expected, w, check)
        if (risk || !(await ready(hosts, service, q.host, w))) {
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
            JSON.stringify({ path: w.path, branch: w.branch, head: w.head }),
          ))
        ) {
          rows.push(held('approval required'))
          continue
        }
        const latest = await hosts.worktrees(q.host)
        const current = latest.worktrees.find(
          (x) =>
            x.id === w.id &&
            x.path === w.path &&
            x.branch === w.branch &&
            x.head === w.head &&
            x.created?.requestId === w.created?.requestId,
        )
        if (
          latest.truncated ||
          !current ||
          keep(current, await service.merged(q.host), q.days) ||
          !(await ready(hosts, service, q.host, current))
        ) {
          rows.push(held('eligibility changed'))
          continue
        }
        const result = await service.remove(
          q.host,
          { worktree: w.id, token: check.token, merged: true, deleteBranch: true, force: false },
          { head: w.head },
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

function sweepRisk(expected: string | undefined, w: Item, check: RemovalCheck) {
  return expected && expected !== w.head ? 'different commit' : unsafe(check, w.branch)
}

async function ready(hosts: HostsService, service: WorktreeService, host: string, w: Item) {
  const { agents, truncated } = await hosts.openAgents(host)
  if (truncated || agents.some((a) => a.worktreeId === w.id)) return false
  const terminals = await hosts.localTerminals?.(host)
  if (terminals?.some((t) => t.worktreeId === w.id && (t.alive || t.recoveryError))) return false
  return service.sweepReady(host, w.id, w.head)
}
