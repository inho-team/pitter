import type {
  ProjectAccount,
  GitHubRepo,
  GitStatus,
  ReviewBlock,
  ReviewCheckRequest,
  ReviewChecksRequest,
  ReviewStatus,
  CreateReview,
  CreatedReview,
} from '@pitter/protocol'
import { Repository } from './local-git-command.js'
import { github, githubAccount, repositoryApi, SignInRequired, type GitHubRequest } from './github.js'

function origin(url: string): GitHubRepo | null {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9-]+)\/([a-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
      url.trim(),
    )
  if (!match?.[1] || !match[2] || /^\.+$/.test(match[2])) return null
  return { owner: match[1], repo: match[2] }
}
function same(a: GitHubRepo, b: GitHubRepo) {
  return (
    (b.host ?? 'github.com').toLowerCase() === 'github.com' &&
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    a.repo.toLowerCase() === b.repo.toLowerCase()
  )
}
function block(s: GitStatus, base: string): ReviewBlock | null {
  if (s.branch === base) return 'default_branch'
  if (s.incomplete || s.changes.length || s.run || !s.head) return 'dirty'
  if (!s.hasUpstream) return 'no_upstream'
  if (s.upstreamName !== 'origin/' + s.branch) return 'fork_head_unsupported'
  if (s.behind) return 'needs_sync'
  if (s.ahead) return 'needs_push'
  return null
}
export function localReviews(
  root: (worktree: string) => Promise<string>,
  request: GitHubRequest = github,
  account?: (worktree: string) => ProjectAccount | null,
) {
  async function target(worktree: string, expected?: GitHubRepo) {
    const git = await Repository.at(await root(worktree))
    if (!(await git.optional('config', '--get', 'remote.origin.url'))) return
    const repo = origin(await git.text('remote', 'get-url', '--all', 'origin'))
    if (!repo || (expected && !same(repo, expected))) return
    const selected = account?.(worktree)
    let authenticated: Promise<GitHubRequest> | undefined
    const send: GitHubRequest = async (path, body) => {
      if (selected) authenticated ??= githubAccount(selected)
      const call = authenticated ? await authenticated : request
      const current = account?.(worktree)
      if (current?.host !== selected?.host || current?.user !== selected?.user) throw new SignInRequired()
      return call(path, body)
    }
    return { git, repo, api: repositoryApi(repo, send) }
  }
  async function checked(a: ReviewCheckRequest | ReviewChecksRequest) {
    const at = await target(a.worktree, a.repo)
    if (!at) throw new Error('The repository changed. Refresh the project and try again.')
    return at.api
  }
  return {
    async status(worktree: string, s: GitStatus): Promise<ReviewStatus> {
      const branch = s.branch
      const none = { repo: null, branch, base: null, pr: null, lookup: 'unavailable' } as const
      if (!branch) return { ...none, block: 'detached_head' }
      const at = await target(worktree)
      if (!at) return { ...none, block: 'unsupported_provider' }
      const { repo, api } = at
      try {
        const [base, pr] = await Promise.all([api.base(), api.find(branch, s.head, true)])
        const open = pr && (pr.state === 'open' || pr.state === 'draft')
        return {
          repo,
          branch,
          base,
          pr,
          lookup: pr ? 'found' : 'not_found',
          block: open ? 'existing_review' : block(s, base),
        }
      } catch (e) {
        const auth = e instanceof SignInRequired
        return {
          ...none,
          repo,
          block: auth ? 'auth_required' : 'unknown',
          message: auth
            ? 'Sign in to GitHub and try again.'
            : 'Could not read pull requests. Check your GitHub access and try again.',
        }
      }
    },
    async pushAllowed(a: CreateReview) {
      const at = await target(a.worktree, a.repo)
      if (!at) return false
      const remote = (await at.git.optional('config', '--get', 'branch.' + a.branch + '.remote'))?.trim() ?? 'origin'
      const push = origin(await at.git.text('remote', 'get-url', '--push', '--all', 'origin'))
      return remote === 'origin' && !!push && same(push, a.repo)
    },
    async create(a: CreateReview, head: string): Promise<CreatedReview> {
      const at = await target(a.worktree, a.repo)
      const changed = {
        state: 'failed',
        reason: 'changed',
        message: 'The branch or repository changed. Refresh the project and try again.',
      } as const
      if (!at) return changed
      const existing = await at.api.find(a.branch, head)
      if (existing && (existing.state === 'open' || existing.state === 'draft'))
        return { state: 'exists', number: existing.number, url: existing.url }
      const [branch, current, remote] = await Promise.all([
        at.git.text('symbolic-ref', '--short', 'HEAD'),
        at.git.head(),
        at.git.optional('rev-parse', '--verify', 'refs/remotes/origin/' + a.branch),
      ])
      if (branch.trim() !== a.branch || current !== head || remote?.trim() !== head || a.base === a.branch)
        return changed
      try {
        return {
          state: 'created',
          ...(await at.api.create({ head: a.branch, base: a.base, title: a.title, body: a.body, draft: a.draft })),
        }
      } catch {
        const found = await at.api.find(a.branch, head).catch(() => null)
        if (found && found.head === head && (found.state === 'open' || found.state === 'draft'))
          return { state: 'created', number: found.number, url: found.url }
        return { state: 'unknown' }
      }
    },
    async checks(a: ReviewChecksRequest) {
      return (await checked(a)).checks(a.number, a.head)
    },
    async check(a: ReviewCheckRequest) {
      return a.checkRunId ? (await checked(a)).details(a.checkRunId) : null
    },
    async rerun(a: ReviewChecksRequest) {
      return (await checked(a)).rerun(a.number, a.head)
    },
  }
}
