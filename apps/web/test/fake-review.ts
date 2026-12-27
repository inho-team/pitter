import type {
  CreatedReview,
  CreateReview,
  ReviewCheck,
  ReviewCheckDetails,
  ReviewDraft,
  ReviewStatus,
} from '@pitter/protocol'
import { type PitterClient } from '../src/api/client.js'

export function fakeReview() {
  /** PR과 CI가 줄 답과, 부른 차례. */
  const prCalls: string[] = []
  const pr: {
    status: ReviewStatus
    checks: ReviewCheck[]
    details: ReviewCheckDetails | null
    drafts: Record<string, ReviewDraft>
    created: CreatedReview | Error
    asked?: CreateReview
    fail?: Error
  } = {
    status: {
      repo: { owner: 'me', repo: 'app' },
      branch: 'feat/x',
      base: 'main',
      block: null,
      pr: null,
      lookup: 'not_found',
    },
    checks: [],
    details: null,
    drafts: { main: { title: 'feat: x', body: 'why', commits: 2 } },
    created: { state: 'created', number: 7, url: 'https://github.com/me/app/pull/7' },
  }
  const api = {
    review: {
      status: async (_h, _w, fresh) => {
        prCalls.push(`status${fresh ? ':fresh' : ''}`)
        if (pr.fail) throw pr.fail
        return pr.status
      },
      draft: async (_h, _w, base) => pr.drafts[base] ?? { title: '', body: '', commits: null },
      create: async (_h, a) => {
        prCalls.push('create')
        pr.asked = a
        if (pr.created instanceof Error) throw pr.created
        return pr.created
      },
      checks: async () => {
        prCalls.push('checks')
        return { checks: pr.checks }
      },
      check: async () => ({ details: pr.details }),
      rerun: async () => {
        prCalls.push('rerun')
        return { count: 1 }
      },
    },
  } satisfies Partial<PitterClient>
  return { api, controls: { pr, prCalls } }
}
