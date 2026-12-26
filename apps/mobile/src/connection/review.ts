import type { CreatedReview, CreateReview, NoteInput, ReviewStatus, ReviewCheck, ReviewDraft } from '@pitter/protocol'
import { call, type Credentials, type Fetch } from './api'

export function reviewApi(fetcher: Fetch, c: Credentials, host: string, worktree: string) {
  const url = '/api/v1/hosts/' + encodeURIComponent(host) + '/review'
  const query = '?worktree=' + encodeURIComponent(worktree)
  async function request<T>(path: string, body?: unknown) {
    return (await call(fetcher, c.origin, path, { token: c.token, ...(body ? { method: 'POST', body } : {}) })) as T
  }
  async function read() {
    const status = await request<ReviewStatus>(url + query + '&fresh=1')
    const pr = status.pr
    if (pr && (pr.state === 'open' || pr.state === 'draft')) {
      const { checks } = await request<{ checks: ReviewCheck[] }>(url + '/checks?fresh=1', {
        worktree,
        number: pr.number,
        repo: pr.repo,
        head: pr.head,
      })
      return { status, checks: checks.filter((check) => !check.stale) }
    }
    if (!pr && !status.block && status.lookup === 'not_found' && status.base && status.repo && status.branch) {
      const draft = await request<ReviewDraft>(url + '/draft' + query + '&base=' + encodeURIComponent(status.base))
      return { status, draft }
    }
    return { status }
  }
  return {
    read,
    create: (input: CreateReview) => request<CreatedReview>(url, input),
    note: (input: NoteInput) => request('/api/v1/notes', input),
  }
}
export type ReviewData = Awaited<ReturnType<ReturnType<typeof reviewApi>['read']>>
export const failedCheck = (c: ReviewCheck) =>
  !c.stale && c.status === 'completed' && (c.conclusion === 'failure' || c.conclusion === 'timed_out')
