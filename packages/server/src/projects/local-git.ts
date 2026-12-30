import type {
  CommitDraft,
  ConflictFix,
  DiffEncodingOptions,
  DiscardRequest,
  GitAction,
  GitComparePoints,
} from '@pitter/protocol'
import { Repository, commitId, fields, utf8, failed } from './local-git-command.js'
import { status, compare } from './local-git-status.js'
import { branches, history, blame, diff, workingDiff } from './local-git-read.js'
import { act, resolveConflict } from './local-git-actions.js'
import { discardChecked, preview } from './local-git-discard.js'

const busy = new Set<string>()

export function localGit(root: (worktreeId: string) => Promise<string>) {
  const repo = async (id: string) => Repository.at(await root(id))
  async function write<T>(id: string, run: (git: Repository) => Promise<T>) {
    const git = await repo(id)
    if (busy.has(git.cwd)) throw failed()
    busy.add(git.cwd)
    try {
      return await run(git)
    } finally {
      busy.delete(git.cwd)
    }
  }

  return {
    status: async (id: string) => status(await repo(id)),
    history: async (id: string, opts: { limit: number; all: boolean }) => history(await repo(id), opts),
    branches: async (id: string) => branches(await repo(id)),
    commitDraft: async (id: string): Promise<CommitDraft> => {
      await repo(id)
      return { kind: 'disabled' }
    },
    blame: async (id: string, path: string, known?: string) => blame(await repo(id), path, known),
    diff: async (id: string, path: string, staged: boolean, encoding?: DiffEncodingOptions) =>
      workingDiff(await repo(id), path, staged, encoding),
    ignored: async (id: string, paths: string[]) => {
      const git = await repo(id)
      if (!paths.length) return []
      for (const path of paths) git.file(path, true)
      return fields(
        utf8(await git.run(['check-ignore', '--stdin', '-z'], { input: paths.join('\0') + '\0', allowMissing: true })),
      )
    },
    compare: async (id: string, base: string) => compare(await repo(id), base),
    compareDiff: async (
      id: string,
      a: GitComparePoints & { path: string; oldPath?: string },
      encoding?: DiffEncodingOptions,
    ) => {
      const git = await repo(id)
      return diff(
        await git.blob(commitId(a.mergeBase), a.oldPath ?? a.path),
        await git.blob(commitId(a.head), a.path),
        encoding,
      )
    },
    act: (id: string, a: GitAction) => write(id, (git) => act(git, a)),
    resolve: (id: string, path: string, fix: ConflictFix) => write(id, (git) => resolveConflict(git, path, fix)),
    discardPreview: async (id: string) => preview(await repo(id)),
    discardChecked: (id: string, files: DiscardRequest['files']) => write(id, (git) => discardChecked(git, files)),
  }
}
