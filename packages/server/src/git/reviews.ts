import type {
  CreatedReview,
  CreateReview,
  GitCommit,
  ReviewCheck,
  ReviewCheckDetails,
  ReviewCheckRequest,
  ReviewChecksRequest,
  ReviewDraft,
  ReviewStatus,
} from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'

export class ReviewService {
  constructor(private readonly hosts: Pick<HostsService, 'gitFor'>) {}

  async status(hostId: string, worktreeId: string): Promise<ReviewStatus> {
    const { git, reviews } = this.hosts.gitFor(hostId)
    return reviews.status(worktreeId, await git.status(worktreeId))
  }
  async draft(hostId: string, worktreeId: string, base: string): Promise<ReviewDraft> {
    const { git } = this.hosts.gitFor(hostId)
    const [remote, history] = await Promise.all([
      git.compare(worktreeId, 'refs/remotes/origin/' + base),
      git.history(worktreeId, { limit: 100, all: false }),
    ])
    if (remote.state !== 'ready') return { title: '', body: '', commits: null }
    return draftOf(since(history.commits, remote.head, remote.mergeBase))
  }
  async create(hostId: string, a: CreateReview, expectedHead?: string): Promise<CreatedReview> {
    const { git, reviews } = this.hosts.gitFor(hostId)
    const s = await git.status(a.worktree)
    if (
      !s.head ||
      s.branch !== a.branch ||
      s.incomplete ||
      s.changes.length ||
      s.run ||
      (expectedHead && s.head !== expectedHead)
    )
      return { state: 'failed', reason: 'changed', message: 'The branch changed. Refresh the project and try again.' }
    if (a.push) {
      if (!(await reviews.pushAllowed(a)))
        return { state: 'failed', reason: 'changed', message: 'Check the repository before pushing this branch.' }
      try {
        await git.act(a.worktree, { op: 'push' })
      } catch {
        return {
          state: 'failed',
          reason: 'push_failed',
          message: 'Could not push this branch. Check your GitHub access and try again.',
        }
      }
    }
    return reviews.create(a, s.head)
  }

  async checks(hostId: string, a: ReviewChecksRequest): Promise<ReviewCheck[]> {
    return this.hosts.gitFor(hostId).reviews.checks(a)
  }
  async check(hostId: string, a: ReviewCheckRequest): Promise<ReviewCheckDetails | null> {
    return this.hosts.gitFor(hostId).reviews.check(a)
  }
  async rerun(hostId: string, a: ReviewChecksRequest) {
    return { count: await this.hosts.gitFor(hostId).reviews.rerun(a) }
  }
}

/** Commits from head back to just before mergeBase (newest first). Follows only the first parent, to leave out commits of other merged branches. */
export function since(commits: GitCommit[], head: string, mergeBase: string): GitCommit[] {
  const byId = new Map(commits.map((c) => [c.id, c]))
  const out: GitCommit[] = []
  for (let c = byId.get(head); c && c.id !== mergeBase; c = byId.get(c.parents[0] ?? '')) out.push(c)
  return out
}

export function draftOf(commits: GitCommit[]): ReviewDraft {
  // Trailers added by tools are not copied into the PR body.
  const rest = (c: GitCommit) =>
    c.message
      .slice(c.subject.length)
      .split('\n')
      .filter((l) => !/^(co-authored-by|signed-off-by):/i.test(l.trim()))
      .join('\n')
      .trim()
  const first = commits.at(-1)
  if (!first) return { title: '', body: '', commits: 0 }
  const body =
    commits.length === 1
      ? rest(first)
      : commits
          .toReversed()
          .map((c) => `- ${c.subject}`)
          .join('\n')
  return { title: first.subject.slice(0, 250), body, commits: commits.length }
}
