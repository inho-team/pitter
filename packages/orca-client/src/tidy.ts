import type { TidyCandidate } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

/**
 * Hypothetical rules that ask only about merged ones. preview neither saves these rules nor deletes anything.
 * Separate from orca's automatic cleanup settings. For repositories with per-project rules, orca answers with those rules.
 */
const MERGED_ONLY = {
  botWorkspaces: { enabled: false },
  merged: { enabled: true },
  unchanged: { enabled: false, afterDays: 1 },
  inactive: { enabled: false, afterDays: 30, action: 'delete' },
  automationRuns: { enabled: false },
  orchestrationWorkers: { enabled: false },
  // Files that exist only in this folder are shown separately by Pitter before deleting.
  keepWhen: 'uncommitted',
} as const

const Shape = z.object({
  rows: z.array(
    z
      .object({
        worktreeId: z.string(),
        repoName: z.string(),
        displayName: z.string(),
        branch: z.string(),
        prNumber: z.number().optional(),
        sizeBytes: z.number().optional(),
        evaluation: z.object({ action: z.enum(['keep', 'delete', 'archive']), reason: z.string().optional() }),
      })
      .passthrough(),
  ),
})

/** Worktrees that are merged and that orca considers safe to delete. Excluded if there is a running agent or terminal, or uncommitted changes. */
export async function mergedWorktrees(conn: OrcaConnection): Promise<TidyCandidate[]> {
  const { rows } = await callOrca(conn, 'workspaceCleanup.preview', { rules: MERGED_ONLY }, Shape, {
    timeoutMs: 120_000,
  })
  return rows
    .filter((r) => r.evaluation.action === 'delete' && r.evaluation.reason === 'merged')
    .map((r) => ({
      worktreeId: r.worktreeId,
      repo: r.repoName,
      name: r.displayName,
      branch: r.branch.replace(/^refs\/heads\//, ''),
      ...(r.prNumber === undefined ? {} : { pr: r.prNumber }),
      ...(r.sizeBytes === undefined ? {} : { bytes: r.sizeBytes }),
    }))
}

export async function workspaceSizes(conn: OrcaConnection) {
  const shape = z.object({
    ok: z.literal(true),
    analysis: z.object({
      worktrees: z.array(
        z.object({ displayName: z.string(), sizeBytes: z.number().nonnegative(), status: z.string() }),
      ),
    }),
  })
  const { analysis } = await callOrca(conn, 'workspaceSpace.analyze', {}, shape, { timeoutMs: 120000 })
  return analysis.worktrees.filter((w) => w.status === 'ok').map((w) => ({ name: w.displayName, bytes: w.sizeBytes }))
}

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
export async function detectedWorktrees(conn: OrcaConnection, repo: string) {
  const result = await callOrca(conn, 'worktree.detectedList', { repo: 'id:' + repo }, Detected)
  if (result.repoId !== repo) throw new Error('Repository changed.')
  return result.worktrees
}
