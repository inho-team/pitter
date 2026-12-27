import { CliTicket, CliTicketCreate, GitHubIssueUrl, type GitHubRepo } from '@pitter/protocol'
import * as z from 'zod'
import { CliError, call } from './client.js'
import { execute, type Run } from './plan-store.js'
import type { Io } from './io.js'

export async function readIssue(io: Io, url: string, run = execute) {
  if (!GitHubIssueUrl.safeParse(url).success) throw new CliError('Expected https://github.com/owner/repo/issues/123.')
  const raw = await run(io, io.cwd, 'gh', [
    'api',
    '--hostname',
    'github.com',
    'repos/' + new URL(url).pathname.slice(1),
  ])
  const issue = z
    .object({
      title: z.string(),
      body: z.string().nullable(),
      html_url: GitHubIssueUrl,
      pull_request: z.never().optional(),
    })
    .safeParse(JSON.parse(raw))
  if (!issue.success || issue.data.html_url.toLowerCase() !== url.toLowerCase())
    throw new CliError('The response is not the requested GitHub issue.')
  const parsed = CliTicketCreate.safeParse({
    title: issue.data.title,
    body: issue.data.body ?? '',
    issue: issue.data.html_url,
  })
  if (!parsed.success) throw new CliError('Issue exceeds ticket limits. Shorten the title or body before importing.')
  return parsed.data
}
const One = z.object({ ticket: CliTicket })
export async function reference(run: Run, repo: GitHubRepo) {
  if (!run.state.ticket) return []
  const { ticket } = await call(run.io, 'GET', '/tickets/' + run.state.ticket, One)
  if (!ticket.issue) return [ticket.key]
  const base = 'https://' + (repo.host ?? 'github.com') + '/' + repo.owner + '/' + repo.repo + '/issues/'
  if (!ticket.issue.toLowerCase().startsWith(base.toLowerCase()))
    throw new CliError('Issue and PR repositories differ.')
  return [ticket.key + ' · ' + ticket.issue]
}
export async function linkTicket(run: Run, link: string, status: 'review' | 'done') {
  if (run.state.ticket) await call(run.io, 'PATCH', '/tickets/' + run.state.ticket, One, { link, status })
}
