import { execFile } from 'node:child_process'
import * as z from 'zod'
import { githubEnvironment, SignInRequired } from './github-account.js'
import type { ProjectAccount, GitHubRepo, PullRequest, ReviewCheck, ReviewCheckDetails } from '@pitter/protocol'

export type GitHubRequest = (path: string, body?: object) => Promise<unknown>
export { SignInRequired }

export async function githubAccount(account: ProjectAccount): Promise<GitHubRequest> {
  const env = await githubEnvironment('github.com', account).catch(() => {
    throw new SignInRequired()
  })
  return (path, body) => send(path, body, env)
}
export const github: GitHubRequest = (path, body) => send(path, body, process.env)
const send = (path: string, body: object | undefined, env: NodeJS.ProcessEnv): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const args = ['api', '--hostname', 'github.com', path]
    if (body) args.push('--method', 'POST', '--input', '-')
    const child = execFile(
      'gh',
      args,
      {
        timeout: 30000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        env: { ...env, GH_PROMPT_DISABLED: '1' },
      },
      (error, stdout, stderr) => {
        if (error)
          return reject(
            /HTTP 401|gh auth login|authentication required/i.test(stderr)
              ? new SignInRequired()
              : new Error('Could not reach GitHub. Try again.'),
          )
        try {
          resolve(stdout.trim() ? JSON.parse(stdout) : null)
        } catch {
          reject(new Error('Could not read the response from GitHub. Try again.'))
        }
      },
    )
    child.stdin?.on('error', reject)
    child.stdin?.end(body && JSON.stringify(body))
  })

const id = z.number().int().positive().safe()
const link = z.url({ protocol: /^https$/ })
const ref = z.object({ ref: z.string(), sha: z.string().regex(/^[a-f0-9]{40}$/) })
const pull = z.object({
  number: id,
  title: z.string(),
  html_url: link,
  draft: z.boolean(),
  state: z.enum(['open', 'closed']),
  merged_at: z.string().nullable(),
  head: ref,
  base: ref,
})
const lineCount = z.number().int().nonnegative().safe()
const pullDetail = pull.extend({ additions: lineCount, deletions: lineCount })
const run = z.object({
  id,
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  html_url: link.nullable(),
  head_sha: z.string(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  output: z
    .object({ title: z.string().nullable(), summary: z.string().nullable(), text: z.string().nullable() })
    .optional(),
})
const conclusions = z.enum([
  'success',
  'failure',
  'cancelled',
  'timed_out',
  'neutral',
  'skipped',
  'pending',
  'action_required',
])
function check(r: z.infer<typeof run>, stale: boolean): ReviewCheck {
  const workflow = r.html_url && new URL(r.html_url).pathname.match(/\/actions\/runs\/(\d+)\//)?.[1]
  const workflowId = id.safeParse(Number(workflow))
  return {
    name: r.name,
    status: r.status === 'completed' ? 'completed' : r.status === 'in_progress' ? 'in_progress' : 'queued',
    conclusion: r.conclusion === null ? null : conclusions.catch('neutral').parse(r.conclusion),
    url: r.html_url,
    checkRunId: r.id,
    ...(workflowId.success ? { workflowRunId: workflowId.data } : {}),
    ...(r.started_at ? { startedAt: r.started_at } : {}),
    ...(r.completed_at ? { completedAt: r.completed_at } : {}),
    ...(stale ? { stale: true } : {}),
  }
}

function summary(checks: ReviewCheck[]): PullRequest['checks'] {
  const current = checks.filter((c) => !c.stale)
  if (
    current.some(
      (c) => c.conclusion === 'failure' || c.conclusion === 'timed_out' || c.conclusion === 'action_required',
    )
  )
    return 'failure'
  if (current.some((c) => c.status !== 'completed' || c.conclusion === 'pending')) return 'pending'
  return current.some((c) => c.conclusion === 'success') ? 'success' : 'neutral'
}

export function repositoryApi(repo: GitHubRepo, request: GitHubRequest) {
  const api = (path: string, body?: object) => request('repos/' + repo.owner + '/' + repo.repo + path, body)
  async function pages<T>(path: string, schema: z.ZodType<T[]>) {
    const all: T[] = []
    for (let page = 1; page <= 10; page++) {
      const rows = schema.parse(await api(path + '?per_page=100&page=' + page))
      all.push(...rows)
      if (rows.length < 100) return all
    }
    throw new Error('There are too many results to check safely.')
  }
  async function checksFor(head: string, stale = false) {
    const runs = await pages(
      '/commits/' + head + '/check-runs',
      z.object({ check_runs: z.array(run) }).transform((x) => x.check_runs),
    )
    return runs.map((r) => check(r, stale || r.head_sha !== head))
  }
  async function byNumber(number: number) {
    return pull.parse(await api('/pulls/' + id.parse(number)))
  }
  async function lineCounts(row: z.infer<typeof pull>) {
    const detail = pullDetail.parse(await api('/pulls/' + row.number))
    // Either branch can move between the list and detail requests.
    if (
      detail.number !== row.number ||
      detail.html_url !== row.html_url ||
      detail.head.sha !== row.head.sha ||
      detail.base.sha !== row.base.sha
    )
      return
    return { additions: detail.additions, deletions: detail.deletions }
  }
  return {
    async base() {
      return z.object({ default_branch: z.string() }).parse(await api('')).default_branch
    },
    async find(branch: string, head: string | null, includeDetails = false): Promise<PullRequest | null> {
      const rows = z
        .array(pull)
        .parse(
          await api(
            '/pulls?state=all&head=' +
              encodeURIComponent(repo.owner + ':' + branch) +
              '&sort=updated&direction=desc&per_page=100',
          ),
        )
      const matches = rows.filter((r) => r.head.ref === branch)
      const row = matches.find((r) => r.state === 'open') ?? matches.find((r) => r.head.sha === head)
      if (!row) return null
      const state = row.merged_at ? 'merged' : row.state === 'closed' ? 'closed' : row.draft ? 'draft' : 'open'
      const [checks, counts] = await Promise.all([
        includeDetails && row.state === 'open' ? checksFor(row.head.sha).catch(() => []) : [],
        includeDetails ? lineCounts(row).catch(() => undefined) : undefined,
      ])
      return {
        repo,
        state,
        number: row.number,
        title: row.title,
        url: row.html_url,
        head: row.head.sha,
        base: row.base.ref,
        checks: summary(checks),
        ...counts,
      }
    },
    async create(input: { title: string; body: string; head: string; base: string; draft: boolean }) {
      const row = z.object({ number: id, html_url: link }).parse(await api('/pulls', input))
      return { number: row.number, url: row.html_url }
    },
    async checks(number: number, expected?: string) {
      const row = await byNumber(number)
      return checksFor(row.head.sha, !!expected && row.head.sha !== expected)
    },
    async details(checkRunId: number): Promise<ReviewCheckDetails> {
      const path = '/check-runs/' + id.parse(checkRunId)
      const row = run.parse(await api(path))
      const annotations = await pages(
        path + '/annotations',
        z.array(z.object({ path: z.string().nullable(), start_line: id.nullable(), message: z.string() })),
      )
      const workflow = check(row, false).workflowRunId
      const jobs = workflow
        ? await pages(
            '/actions/runs/' + workflow + '/jobs',
            z
              .object({
                jobs: z.array(
                  z.object({
                    name: z.string(),
                    steps: z.array(z.object({ name: z.string(), conclusion: z.string().nullable() })).default([]),
                  }),
                ),
              })
              .transform((x) => x.jobs),
          )
        : []
      return {
        name: row.name,
        title: row.output?.title ?? null,
        summary: row.output?.summary ?? null,
        text: row.output?.text ?? null,
        annotations: annotations.map((a) => ({ path: a.path, line: a.start_line, message: a.message })),
        jobs: jobs.map((j) => ({
          name: j.name,
          failedSteps: j.steps.filter((s) => s.conclusion === 'failure').map((s) => s.name),
          log: null,
        })),
      }
    },
    async rerun(number: number, expected?: string) {
      const row = await byNumber(number)
      if (row.state !== 'open' || !expected || row.head.sha !== expected) return 0
      const runs = new Set<number>()
      for (const c of await checksFor(expected)) {
        if (!c.stale && c.workflowRunId && (c.conclusion === 'failure' || c.conclusion === 'timed_out'))
          runs.add(c.workflowRunId)
      }
      let count = 0
      for (const workflow of runs) {
        const path = '/actions/runs/' + workflow
        const current = z.object({ head_sha: z.string(), status: z.string() }).parse(await api(path))
        const latest = await byNumber(number)
        if (
          current.head_sha !== expected ||
          current.status !== 'completed' ||
          latest.state !== 'open' ||
          latest.head.sha !== expected
        )
          continue
        await api(path + '/rerun-failed-jobs', {})
        count++
      }
      return count
    },
  }
}
