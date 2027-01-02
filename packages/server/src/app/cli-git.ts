import { mountCliSettings } from '../cli/cli-settings.js'
import { ProjectDefaultsStore } from '../projects/project-defaults.js'
import type { LogService } from '../devices/logs.js'
import { mountSlotCli } from '../agents/slot-routes.js'
import { mountArchive } from './cli-archive.js'
import { mountProjectCli } from '../cli/cli-projects.js'
import { mountAgentUsage } from './cli-usage.js'
import { localGameCli } from '../game/game-routes.js'
import { localGame } from './local-game.js'
import type { Forwards } from '../browser/forward.js'
import { mountForwards } from './forward-routes.js'
import { mountKibitzer } from '../kibitzer/routes.js'
import type { Kibitzer } from '../kibitzer/service.js'
import { draftRoute } from '../hosts/templates.js'
import { WorktreeMove, CreateReview, ReviewChecksRequest } from '@pitter/protocol'
import { Hono } from 'hono'
import { stream } from 'hono/streaming'
import * as z from 'zod'
import { sameToken, toApiError } from '../shared/http.js'
import { createCliRoutes, type CliServices } from '../cli/cli-access.js'
import { ReviewService } from '../git/reviews.js'
import { answerQuotes } from '../trading/paper-trades.js'
import type { ReviewDeps } from '../git/review-routes.js'
import type { WorktreeService } from '../git/worktree-service.js'
import { sweep, Sweep } from './cli-sweep.js'

const place = z.object({ host: z.string().min(1), worktree: z.string().min(1) })
const create = z.strictObject({ host: z.string(), head: z.string().min(1), input: CreateReview })
const checks = z.strictObject({ host: z.string(), input: ReviewChecksRequest, wait: z.boolean() })

export function localCli(
  cli: CliServices,
  token: string,
  { hosts, prWatch }: ReviewDeps,
  worktrees: WorktreeService,
  forwards?: Forwards,
  kibitzer?: Kibitzer,
  log: (line: string) => void = () => {},
  {
    game,
    awake,
    approveLocalProject,
  }: Pick<import('./server-options.js').PitterServerOptions, 'game' | 'approveLocalProject' | 'awake'> = {},
  store?: import('../storage/store.js').Store,
  logs?: LogService,
) {
  const app = new Hono()
  if (game) app.route('/', localGameCli(game, token))
  else localGame(app, token, cli.approvals, log)
  const reviews = new ReviewService(hosts)
  for (const path of [
    '/archive/*',
    '/export',
    '/agent-usage',
    '/slots',
    '/git/*',
    '/templates',
    '/settings',
    '/forwards',
    '/kibitzer',
    '/trends',
    '/trends/*',
    '/paper-trades',
    '/paper-trades/*',
  ])
    app.use(path, async (c, next) => {
      const header = c.req.header('authorization')
      if (!header?.startsWith('Bearer ') || !sameToken(header.slice(7), token))
        return c.json({ code: 'unauthorized', message: 'Local CLI access required.' }, 401)
      await next()
    })
  mountSlotCli(app, hosts, cli.approvals)
  if (store) mountArchive(app, store, hosts)
  app.get('/export', (c) => {
    c.header('Cache-Control', 'no-store')
    c.header('Content-Type', 'application/x-ndjson')
    return stream(c, async (out) => {
      for await (const line of hosts.archive(c.req.raw.signal)) {
        if (out.aborted) break
        await out.write(line)
      }
    })
  })
  mountProjectCli(app, hosts, approveLocalProject)
  if (cli.trendsRoutes) app.route('/trends', cli.trendsRoutes)
  app.get('/paper-trades', (c) => c.json(cli.paperTrades.list()))
  app.get('/paper-trades/quotes', (c) => answerQuotes(c, cli.paperTrades))
  if (hosts.router?.ledger) mountAgentUsage(app, hosts.router.ledger, cli.approvals)
  if (forwards) mountForwards(app, cli.lookup, forwards)
  if (kibitzer) mountKibitzer(app, kibitzer, cli.approvals)
  app.on(['POST', 'PATCH'], '/templates', draftRoute(hosts, true))
  mountCliSettings(app, {
    teams: cli.teams,
    ...(cli.approvals ? { approvals: cli.approvals } : {}),
    hosts,
    logs,
    awake,
    projects: store ? new ProjectDefaultsStore(store, hosts, () => cli.teams.snapshot()) : undefined,
  })
  app.onError((e, c) => {
    if (e instanceof z.ZodError) return c.json({ code: 'bad_request', message: 'Invalid Git request.' }, 400)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  })
  const id = z.string().min(1).max(4096)
  app.get('/git/refs', async (c) => {
    const input = z.strictObject({ host: id, repo: id, query: z.string().max(4096).default('') }).parse(c.req.query())
    return c.json(await worktrees.refs(input.host, input.repo, input.query))
  })
  app.get('/git/merged', async (c) => c.json(await worktrees.merged(id.parse(c.req.query('host')))))
  app.post('/git/sweep', async (c) =>
    c.json(
      await sweep(hosts, worktrees, Sweep.parse(await c.req.json()), async (workspace, impact) => {
        return (
          (await cli.approvals?.wait({
            operation: 'worktree.delete',
            summary: 'Delete worktree',
            target: workspace.worktreeId,
            workspace,
            impact,
            signal: c.req.raw.signal,
          })) === 'approved'
        )
      }),
    ),
  )
  app.post('/git/worktree-status', async (c) => {
    const { host, ...move } = WorktreeMove.extend({ host: z.string().min(1) }).parse(await c.req.json())
    return c.json(await worktrees.move(host, move))
  })
  app.post('/git/status', async (c) => {
    const a = place.parse(await c.req.json())
    return c.json(await reviews.status(a.host, a.worktree))
  })
  app.post('/git/review', async (c) => {
    const a = create.parse(await c.req.json())
    const state = await cli.approvals?.wait({
      operation: 'action.pr',
      summary: 'Create pull request',
      target: a.input.repo.owner + '/' + a.input.repo.repo + ' · ' + a.input.base,
      impact: JSON.stringify(a.input),
      workspace: { hostId: a.host, worktreeId: a.input.worktree },
      signal: c.req.raw.signal,
    })
    if (state !== 'approved' || c.req.raw.signal.aborted)
      return c.json({ code: 'forbidden', message: 'Approval required.' }, 403)
    const result = await reviews.create(a.host, a.input, a.head)
    prWatch?.refresh(a.host, a.input.worktree)
    return c.json(result)
  })
  for (const path of ['/requests/:id/wait', '/tasks/:id/wait', '/terminals/:id/wait', '/git/checks']) {
    app.use(path, async (c, next) => {
      const key = c.req.header('x-pitter-wait')
      const slots = hosts.localSessions?.slots
      if (!slots || !key || !sameToken(c.req.header('authorization') ?? '', 'Bearer ' + token)) return next()
      if (path === '/git/checks' && !checks.safeParse(await c.req.json().catch(() => null)).data?.wait) return next()
      const reason = path === '/git/checks' ? 'ci' : path.startsWith('/terminals') ? 'build' : 'worker'
      await slots.wait(key, reason, next())
    })
  }
  app.post('/git/checks', async (c) => {
    const a = checks.parse(await c.req.json())
    if (a.wait)
      await new Promise<void>((resolve) => {
        const signal = c.req.raw.signal
        const done = () => {
          clearTimeout(timer)
          hosts.off('tree', changed)
          signal.removeEventListener('abort', done)
          resolve()
        }
        const changed = (id: string) => {
          if (id === a.host) done()
        }
        const timer = setTimeout(done, 30000)
        hosts.on('tree', changed)
        signal.addEventListener('abort', done, { once: true })
        if (signal.aborted) done()
      })
    return c.json({ checks: await reviews.checks(a.host, a.input) })
  })
  app.route(
    '/',
    createCliRoutes(
      cli,
      (t) => (sameToken(t, token) ? cli.lookup.local() : undefined),
      (target) => hosts.templates(target),
    ),
  )
  return app
}
