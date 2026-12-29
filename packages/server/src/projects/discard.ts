import type { DiscardableChange, DiscardRequest, GitChange } from '@pitter/protocol'
import { settled } from '../shared/errors.js'
import { hashContents, sha256 } from './git-contents.js'
import type { OrcaDeps } from '../orca/orca-deps.js'

import type { BoundPort } from './project-ports.js'

type Git<C> = BoundPort<Pick<OrcaDeps['git'], 'status' | 'diff' | 'discard'>, C> & {
  discardPreview?(worktree: string): Promise<DiscardableChange[]>
  discardChecked?(worktree: string, files: DiscardRequest['files']): Promise<{ kept: string[] }>
}

/** A chosen file changed after it was reviewed. Nothing was discarded. */
export class DiscardChanged extends Error {
  constructor(readonly files: DiscardableChange[]) {
    super('The file changed after it was reviewed.')
  }
}

const same = (a: Pick<GitChange, 'path' | 'area'>, b: Pick<GitChange, 'path' | 'area'>) =>
  a.path === b.path && a.area === b.area

/** Changes that can be discarded, and the current state (token). Unresolved conflicts are left out. */
export async function discardable<C>(git: Git<C>, conn: C, worktreeId: string): Promise<DiscardableChange[]> {
  if (git.discardPreview) return git.discardPreview(worktreeId)
  const changes = (await git.status(conn, worktreeId)).changes.filter((c) => !c.conflict)
  const contents = await hashContents(git, conn, worktreeId, changes)
  return changes.map((c, i) => ({
    ...c,
    token: sha256(JSON.stringify([c.status, c.oldPath, c.added, c.removed, contents[i]])),
  }))
}

/** Discards only if every chosen change is exactly as reviewed. kept are files that were only unstaged. */
export async function discard<C>(
  git: Git<C>,
  conn: C,
  { worktree, files }: DiscardRequest,
): Promise<{ kept: string[] }> {
  if (git.discardChecked) return git.discardChecked(worktree, files)
  const now = await discardable(git, conn, worktree)
  const chosen = files.flatMap((f) => now.filter((c) => same(c, f) && c.token === f.token))
  if (chosen.length !== files.length) throw new DiscardChanged(now)
  const staged = chosen.filter((c) => c.area === 'staged')
  return await git
    .discard(conn, worktree, {
      paths: chosen.filter((c) => c.area !== 'staged').map((c) => c.path),
      // orca sees a rename as deleting the old path and adding the new one.
      stagedPaths: staged.flatMap((c) => (c.status === 'R' && c.oldPath ? [c.path, c.oldPath] : [c.path])),
    })
    .catch((e: unknown) => {
      throw settled('git.bulkDiscard', e)
    })
}
