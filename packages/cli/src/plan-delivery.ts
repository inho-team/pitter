import { GitHubRepo, type CliWorktree, type PlanStep } from '@pitter/protocol'
import * as z from 'zod'
import { requireOutsideTeam } from './agent-team.js'
import { call, CliError, teamEnabled } from './client.js'
import { agentSessionId } from './io.js'
import { execute, git, type Run, type Wave } from './plan-store.js'
import { clean } from './plan-task.js'
import { linkTicket, reference } from './issue.js'
import { sweepHost } from './sweep.js'

// A plan may have waited for checks or approval while its caller joined a team.
async function recheckDelivery(io: Run['io']) {
  const me = agentSessionId(io.env)
  if (me && teamEnabled(io, true)) await requireOutsideTeam(io, me)
}

const Status = z.object({
  repo: GitHubRepo,
  branch: z.string(),
  base: z.string().nullable(),
  lookup: z.string(),
  block: z.string().nullable(),
  pr: z
    .object({ url: z.string(), head: z.string().optional(), state: z.string(), base: z.string().optional() })
    .nullable(),
})
const Created = z.discriminatedUnion('state', [
  z.object({ state: z.enum(['created', 'exists']), url: z.string() }),
  z.object({ state: z.literal('unknown') }),
  z.object({ state: z.literal('failed'), message: z.string() }),
])
const View = z.object({
  number: z.number().int().positive(),
  url: z.string(),
  headRefOid: z.string(),
  headRefName: z.string(),
  baseRefName: z.string(),
  state: z.string(),
  isDraft: z.boolean(),
  mergeStateStatus: z.string(),
  reviewDecision: z.string().nullable(),
  reviews: z.array(z.object({ state: z.string(), body: z.string(), commit: z.object({ oid: z.string() }).nullish() })),
})
const Checks = z.object({
  checks: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      stale: z.boolean().optional(),
    }),
  ),
})

function identify(url: string, repo: GitHubRepo) {
  const u = new URL(url)
  const prefix = '/' + repo.owner + '/' + repo.repo + '/pull/'
  if (
    u.protocol !== 'https:' ||
    u.host !== (repo.host ?? 'github.com') ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !u.pathname.startsWith(prefix) ||
    !/^\d+$/.test(u.pathname.slice(prefix.length))
  )
    throw new CliError('Unexpected PR URL.')
}

function sameRepo(a: GitHubRepo | undefined, b: GitHubRepo) {
  return a?.owner === b.owner && a.repo === b.repo && a.host === b.host
}

async function create(run: Run, w: Wave, step: PlanStep, host: string) {
  const { io, state, plan } = run
  const at = { host, worktree: w.tree }
  const status = await call(io, 'POST', '/git/status', Status, at, 90000)
  if (status.branch !== w.branch) throw new CliError('Branch changed before delivery.')
  const base = state.mode === 'pr' && state.waves.length > 1 ? w.baseBranch : status.base
  if (!base || base === w.branch) throw new CliError('Missing or unsafe PR base.')
  if (w.creating && (w.prBase !== base || !sameRepo(w.repo, status.repo)))
    throw new CliError('PR repository or base changed.')
  w.prBase = base
  w.repo = status.repo
  if (status.pr) {
    if (!w.creating || status.pr.head !== w.head || status.pr.base !== base || status.pr.state !== 'open')
      throw new CliError('Inspect the existing PR before resuming.')
    w.url = status.pr.url
  } else {
    if (
      w.creating ||
      status.lookup !== 'not_found' ||
      (status.block && !['needs_push', 'no_upstream'].includes(status.block))
    )
      throw new CliError('PR creation is blocked or uncertain. Inspect the branch before continuing.')
    const input = {
      worktree: w.tree,
      branch: w.branch,
      repo: status.repo,
      base,
      title: step.title.slice(0, 250),
      body: [
        plan.title,
        plan.goal,
        ...(await reference(run, status.repo)),
        step.criteria,
        'Checks: ' + plan.checks.join(', '),
      ].join('\n\n'),
      push: true,
      draft: false,
    }
    await recheckDelivery(io)
    w.creating = true
    run.save()
    const result = await call(io, 'POST', '/git/review', Created, { host, head: w.head, input }, 240000)
    if (result.state === 'failed') {
      w.creating = false
      run.save()
      throw new CliError(result.message)
    }
    if (result.state !== 'created') throw new CliError('PR outcome uncertain. Resume to look up the branch.')
    w.url = result.url
  }
  identify(w.url, w.repo)
  run.save()
}

async function view(run: Run, w: Wave) {
  identify(w.url!, w.repo!)
  const data = await execute(run.io, w.path!, 'gh', ['pr', 'view', w.url!, '--json', Object.keys(View.shape).join(',')])
  const pr = View.parse(JSON.parse(data))
  if (
    pr.url !== w.url ||
    pr.headRefName !== w.branch ||
    pr.headRefOid !== w.head ||
    pr.baseRefName !== w.prBase ||
    !pr.url.endsWith('/' + pr.number)
  )
    throw new CliError('PR identity or head changed.')
  return pr
}

function pending(pr: z.infer<typeof View>, checks: z.infer<typeof Checks>['checks']) {
  return (
    pr.reviewDecision === 'CHANGES_REQUESTED' ||
    pr.reviewDecision === 'REVIEW_REQUIRED' ||
    checks.some((c) => c.status !== 'completed') ||
    pr.mergeStateStatus === 'UNKNOWN'
  )
}

async function inlineFeedback(run: Run, w: Wave, number: number) {
  const repo = w.repo!
  const raw = await execute(run.io, w.path!, 'gh', [
    'api',
    '--hostname',
    repo.host ?? 'github.com',
    'repos/' + repo.owner + '/' + repo.repo + '/pulls/' + number + '/comments?per_page=100',
    '--paginate',
    '--slurp',
  ])
  const comment = z.object({ commit_id: z.string(), path: z.string(), body: z.string(), line: z.number().nullish() })
  return z
    .array(z.array(comment))
    .parse(JSON.parse(raw))
    .flat()
    .filter((c) => c.commit_id === w.head)
}

async function inspect(run: Run, w: Wave, host: string) {
  let wait = false
  for (;;) {
    run.ensure()
    let pr = await view(run, w)
    if (pr.state === 'MERGED') return 'merged'
    if (w.merging || pr.state !== 'OPEN' || pr.isDraft)
      throw new CliError('Inspect the PR. A merge will not be repeated.')
    const input = { repo: w.repo, worktree: w.tree, number: pr.number, head: w.head }
    const r = await call(run.io, 'POST', '/git/checks', Checks, { host, input, wait }, 120000)
    if (wait) {
      pr = await view(run, w)
      if (pr.state === 'MERGED') return 'merged'
      if (pr.state !== 'OPEN' || pr.isDraft) throw new CliError('PR no longer open for delivery.')
    }
    const checks = r.checks.filter((c) => !c.stale)
    const failed = checks.filter(
      (c) => c.status === 'completed' && !['success', 'skipped', 'neutral'].includes(c.conclusion ?? ''),
    )
    const comments = pr.reviews.filter(
      (r) => r.commit?.oid === w.head && ['CHANGES_REQUESTED', 'COMMENTED'].includes(r.state),
    )
    if (failed.length || comments.length) {
      const inline = comments.length ? await inlineFeedback(run, w, pr.number) : []
      return JSON.stringify({ failed, comments, inline }).slice(0, 16000)
    }
    if (pending(pr, checks)) {
      wait = true
      continue
    }
    if (pr.mergeStateStatus !== 'CLEAN') throw new CliError('Merge blocked: ' + pr.mergeStateStatus)
    return 'ready'
  }
}

async function merge(run: Run, w: Wave, host: string, approval?: string) {
  if (approval !== w.head || !(await run.io.confirm?.('merge ' + w.url + ' ' + w.head)))
    throw new CliError('User approval required for ' + w.url + ' --approve-merge ' + w.head, 'waiting_approval')
  if ((await inspect(run, w, host)) !== 'ready') throw new CliError('Review changed before merge.')
  await recheckDelivery(run.io)
  w.merging = true
  run.save()
  await execute(run.io, w.path!, 'gh', ['pr', 'merge', w.url!, '--merge', '--match-head-commit', w.head!])
  if ((await view(run, w)).state !== 'MERGED') throw new CliError('Merge not confirmed. Resume to check status.')
}

async function repairHead(run: Run, w: Wave, host: string) {
  const { io } = run
  const status = await call(io, 'POST', '/git/status', Status, { host, worktree: w.tree }, 90000)
  if (
    !sameRepo(w.repo, status.repo) ||
    status.branch !== w.branch ||
    !status.pr ||
    !w.prBase ||
    status.pr.base !== w.prBase ||
    status.base === w.branch ||
    status.pr.url !== w.url ||
    status.pr.state !== 'open'
  )
    throw new CliError('Repair PR changed.')
  return status.pr.head
}

export async function deliver(run: Run, w: Wave, step: PlanStep, current: CliWorktree, approval?: string) {
  const { io, state } = run
  const host = current.hostId
  if (state.mode === 'run') return true
  if (!w.merged) {
    run.ensure()
    if ((await clean(io, w.path!)) !== w.head || (await git(io, w.path!, 'branch', '--show-current')) !== w.branch)
      throw new CliError('Verified branch changed.')
    if (!w.url) await create(run, w, step, host)
    await linkTicket(run, w.url!, 'review')
    if (state.mode === 'pr') return true
    if (w.repair) {
      const remote = await repairHead(run, w, host)
      if (remote !== w.head) {
        if (!w.previous || remote !== w.previous) throw new CliError('Remote head changed.')
        const phrase = 'push ' + w.url + ' ' + w.branch + ' ' + w.head
        if (!(await io.confirm?.(phrase))) throw new CliError('User approval required to ' + phrase, 'waiting_approval')
        run.ensure()
        if ((await repairHead(run, w, host)) !== remote || (await clean(io, w.path!)) !== w.head)
          throw new CliError('Repair changed before push.')
        await recheckDelivery(io)
        await git(io, w.path!, 'push', 'origin', w.head + ':refs/heads/' + w.branch)
      }
      w.repair = undefined
      run.save()
    }
    const result = await inspect(run, w, host)
    if (result === 'ready') await merge(run, w, host, approval)
    else if (result !== 'merged') {
      w.repair = result
      w.previous = w.head
      w.head = undefined
      w.task = undefined
      w.request = io.uuid()
      run.save()
      return false
    }
    w.merged = true
    run.save()
  }
  if (!run.plan.steps.some((s) => !s.done && s.id !== step.id && !state.waves.some((x) => x.id === s.id && x.done)))
    await linkTicket(run, w.url!, 'done')
  if (state.target) {
    w.cleanup = 'KEEP reused worktree'
    run.save()
    return true
  }
  await recheckDelivery(io)
  const report = await sweepHost(io, host, true, [], 0, { id: w.tree!, head: w.head! })
  w.cleanup = report.rows.map((r) => r.action + ' ' + r.reason).join(', ') || 'No matching worktree'
  run.save()
  return true
}
