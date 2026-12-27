import { mountGoals } from './cli-goals.js'
import { runBatch, type Templates } from './cli-batch.js'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  MarkReview,
  TeamRequest,
  PromptProfileId,
  profileInstructions,
  BatchRequest,
  CLI_READ_MAX,
  CLI_SESSION_STATUSES,
  CLI_TERMINAL_READ_MAX,
  CLI_WAIT_SLICE_MS,
  CliConnection,
  CliHere,
  CliSend,
  CliSessionClose,
  CliSessionStop,
  CliStart,
  CliTaskRetry,
  CliTaskSend,
  CliTaskStart,
  CliTerminalCreate,
  CliTerminalSend,
  CliTerminalWait,
  CliTicketCreate,
  CliTicketUpdate,
  parseTicketKey,
  TicketFilter,
  ticketKey,
  type ApiError,
  type CliTicket,
  type Ticket,
} from '@pitter/protocol'
import { Hono, type Context } from 'hono'
import * as z from 'zod'
import { en } from 'zod/locales'
import { mountToolCliRoutes, type BotOf, type BotTools } from '../channels/bot-tools.js'
import type { BrowserAgents } from '../browser/browser-agent.js'
import { mountBrowserCliRoutes } from '../browser/browser-cli-routes.js'
import type { ComputerControl } from '../computer/computer-control.js'
import { mountComputerCliRoutes } from '../computer/computer-routes.js'
import type { CliCaller } from '../callers/cli-caller.js'
import { type CliLookup } from '../callers/cli-lookup.js'
import { DraftBusy } from '../shared/terminal-draft.js'
import { LookupError } from '../shared/errors.js'
import { absolute } from '../callers/cli-paths.js'
import type { CliMessages } from '../callers/cli-messages.js'
import type { CliSessions } from '../tasks/cli-sessions.js'
import type { CliTasks } from '../tasks/cli-tasks.js'
import type { CliTerminals } from './cli-terminals.js'
import { toApiError } from '../shared/http.js'
import type { TeamsService } from '../teams/teams.js'
import type { TicketsService } from '../teams/tickets.js'
import { mountVideoCliRoutes } from '../video/video-routes.js'
import type { VideoService } from '../video/video.js'
import type { DesignChecks } from '../design/design-check.js'
import { mountDesignCliRoutes } from '../design/design-routes.js'
import type { Captures } from '../capture/captures.js'
import { mountCaptureCliRoutes } from '../capture/capture-routes.js'
import { mountSceneCliRoutes, type SceneCli } from '../scenes/scene-routes.js'

export const CLI_FILE = 'cli.json'

const fail = (c: Context, status: 400 | 401 | 403 | 404, code: ApiError['code'], message: string) =>
  c.json({ code, message } satisfies ApiError, status)
// The command shows the reason as is, so write it in English.
const error = en().localeError
const body = async <T>(c: Context, schema: z.ZodType<T>) =>
  schema.safeParse(await c.req.json().catch(() => null), { error })
const why = (e: z.ZodError) => e.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')

/** Writes the connection details the command reads (0600). Swaps in a temporary file so a half-written file is never visible. */
export function writeCliConnection(dataDir: string, c: CliConnection): void {
  const tmp = join(dataDir, `${CLI_FILE}.${process.pid}.tmp`)
  rmSync(tmp, { force: true })
  writeFileSync(tmp, JSON.stringify(c), { mode: 0o600, flag: 'wx' })
  renameSync(tmp, join(dataDir, CLI_FILE))
}

/** Deletes it on shutdown. If another server rewrote it meanwhile, leaves it. */
export function removeCliConnection(dataDir: string, token: string): void {
  const file = join(dataDir, CLI_FILE)
  try {
    if (CliConnection.parse(JSON.parse(readFileSync(file, 'utf8'))).token === token) rmSync(file)
  } catch {
    // Already gone, or not written by this server.
  }
}

/** Services the command routes use. */
export type CliServices = {
  teamRun?: ReturnType<typeof import('../tasks/team-service.js').teamService>['request']
  approvals?: Pick<import('../shared/approvals.js').Approvals, 'wait'>
  tickets: TicketsService
  teams: TeamsService
  lookup: CliLookup
  messages: CliMessages
  sessions: CliSessions
  tasks: CliTasks
  terminals: CliTerminals
  browser: BrowserAgents
  computer: ComputerControl
  video: VideoService
  scenes: SceneCli
  knowledgeRoutes?: Hono
  design: DesignChecks
  capture: Captures
  /** Tools made by bots. The bot is found from the calling session. */
  tools?: { service: BotTools; botOf: BotOf }
}

function authenticate(
  cli: Hono<{ Variables: { caller: CliCaller } }>,
  auth: (token: string | undefined) => CliCaller | undefined,
  templates?: Templates,
  teamRun?: CliServices['teamRun'],
) {
  const internal = new WeakMap<Request, CliCaller>()
  cli.use('*', async (c, next) => {
    const h = c.req.header('authorization')
    const caller = internal.get(c.req.raw) ?? auth(h?.startsWith('Bearer ') ? h.slice(7) : undefined)
    if (!caller) return fail(c, 401, 'unauthorized', 'Authentication is required. Restart the Pitter app.')
    c.set('caller', caller)
    await next()
  })
  cli.post('/batch', async (c) => {
    const parsed = await body(c, BatchRequest)
    if (!parsed.success) return fail(c, 400, 'bad_request', why(parsed.error))
    const caller = c.get('caller')
    const response = await runBatch(
      parsed.data,
      async (path, init) => {
        const request = new Request('http://batch.local' + path, init)
        internal.set(request, caller)
        return cli.fetch(request)
      },
      caller,
      c.req.raw.signal,
      templates,
      teamRun,
    )
    return c.json(response)
  })
}

/**
 * Routes only for the pitter command. Uses a token separate from the screen API. auth decides the calling device from the token.
 * Only these are possible: reading and creating tickets and changing their status and links (no deleting), looking up devices, worktrees and sessions, starting chats and messaging, stopping and closing, handing out work,
 * terminals, agent browser spaces, and permitted app control. Other devices follow the permission table in the design (krill-cli-remote).
 */
export function createCliRoutes(
  {
    teamRun,
    tickets,
    teams,
    lookup,
    messages,
    sessions,
    tasks,
    terminals,
    browser,
    computer,
    approvals,
    tools,
    video,
    scenes,
    design,
    knowledgeRoutes,
    capture,
  }: CliServices,
  auth: (token: string | undefined) => CliCaller | undefined,
  templates?: Templates,
): Hono {
  const cli = new Hono<{ Variables: { caller: CliCaller } }>()
  authenticate(cli, auth, templates, teamRun)
  cli.use('/browser/*', async (c, next) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', 'Browser commands work only on the computer that has the Pitter app.')
    await next()
  })
  // The video engine reads and writes files on this computer.
  cli.use('/video/*', async (c, next) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', 'Video commands work only on the computer that has the Pitter app.')
    await next()
  })
  cli.use('/design/*', async (c, next) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', 'UI check commands work only on the computer that has the Pitter app.')
    await next()
  })
  cli.use('/capture/*', async (c, next) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', 'Capture commands work only on the computer that runs the Pitter app.')
    await next()
  })
  // Scenes from other devices will be opened in the next stage.
  for (const path of ['/scenes', '/scenes/*'])
    cli.use(path, async (c, next) => {
      if (!c.get('caller').local)
        return fail(c, 403, 'forbidden', '3D scene commands work only on the computer that has the Pitter app.')
      await next()
    })
  if (teamRun)
    cli.post('/agent-team', async (c) => {
      const q = await body(c, TeamRequest)
      if (!q.success) return fail(c, 400, 'bad_request', why(q.error))
      return c.json({ result: await teamRun(c.get('caller'), q.data.me, q.data.action) })
    })
  mountDoctor(cli, teams)
  mountProfiles(cli, teams)
  mountGoals(cli, teams, lookup)
  mountTickets(cli, tickets, teams)
  cli.get('/hosts', (c) => c.json({ hosts: lookup.hosts(c.get('caller')) }))
  cli.get('/worktrees/current', async (c) => {
    const here = CliHere.safeParse(c.req.query())
    if (!here.success || !Object.values(here.data).every(absolute))
      return fail(c, 400, 'bad_request', 'The absolute path of the current folder is required.')
    return c.json({ worktree: await lookup.current(here.data, c.get('caller')) })
  })
  cli.get('/worktrees', async (c) =>
    c.json(await lookup.worktrees({ host: c.req.query('host'), repo: c.req.query('repo') })),
  )
  cli.get('/sessions', async (c) => {
    const given = c.req.query('status')
    const status = CLI_SESSION_STATUSES.find((s) => s === given)
    if (given !== undefined && !status) return fail(c, 400, 'bad_request', `Unknown status: ${given}`)
    return c.json(
      await lookup.sessions(
        { host: c.req.query('host'), worktree: c.req.query('worktree'), status, me: c.req.query('me') },
        c.get('caller'),
      ),
    )
  })
  /** For a closed chat, also says who closed it. */
  const explained = <T>(id: string, work: Promise<T>) =>
    work.catch((e: unknown) => {
      throw sessions.explain(id, e)
    })
  cli.get('/sessions/:id', async (c) => {
    const id = c.req.param('id')
    const found = await explained(id, lookup.session(id, c.req.query('host'), c.req.query('me'), c.get('caller')))
    return c.json({ ...found, marks: sessions.marks(id) })
  })
  cli.post('/sessions', async (c) => {
    const input = await body(c, CliStart)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ sent: await messages.start(input.data, c.get('caller')) })
  })
  cli.post('/sessions/:id/messages', async (c) => {
    const input = await body(c, CliSend)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ sent: await messages.send(c.req.param('id'), input.data, c.get('caller')) })
  })
  mountHaltRoutes(cli, sessions, tasks, teamRun, explained)
  const upTo = (max: number, s: string | undefined) => {
    const n = /^\d+$/.test(s ?? '') ? Number(s) : 0
    return n >= 1 && n <= max ? n : undefined
  }
  cli.get('/requests/:requestId/wait', async (c) => {
    const requestId = c.req.param('requestId')
    if (!z.uuid().safeParse(requestId).success) return fail(c, 400, 'bad_request', 'That is not a request ID.')
    const timeoutMs = upTo(CLI_WAIT_SLICE_MS, c.req.query('timeoutMs'))
    if (!timeoutMs) return fail(c, 400, 'bad_request', 'The wait time is not valid.')
    return c.json({ wait: await messages.wait({ requestId, timeoutMs, host: c.req.query('host') }) })
  })
  cli.get('/sessions/:id/entries', async (c) => {
    const limit = upTo(CLI_READ_MAX, c.req.query('limit'))
    if (!limit) return fail(c, 400, 'bad_request', 'The number of items to read is not valid.')
    return c.json({ read: await messages.read(c.req.param('id'), { limit, host: c.req.query('host') }) })
  })
  const me = z.string().min(1).optional()
  cli.post('/tasks/:id/notes', async (c) => {
    const input = await body(c, z.strictObject({ me, text: z.string().trim().min(1).max(2000) }))
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ task: await tasks.note(c.req.param('id'), input.data.text, input.data.me, c.get('caller')) })
  })
  cli.post('/tasks/:id/gate', async (c) => {
    const input = await body(c, z.strictObject({ me, answer: z.string().min(1).max(200) }))
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ task: await tasks.decide(c.req.param('id'), input.data.answer, input.data.me, c.get('caller')) })
  })
  cli.post('/tasks', async (c) => {
    const input = await body(c, CliTaskStart)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    if (input.data.terminal) await terminals.checkTask(input.data, c.get('caller'))
    if (input.data.ticket && !tickets.snapshot().tickets.some((t) => ticketKey(t) === input.data.ticket))
      return fail(c, 404, 'not_found', 'The ticket to link does not exist.')
    return c.json({ started: await tasks.start(input.data, c.get('caller')) })
  })
  cli.get('/tasks', async (c) =>
    c.json({ tasks: await tasks.list({ all: c.req.query('all') === '1', me: c.req.query('me') }, c.get('caller')) }),
  )
  cli.get('/tasks/:id', (c) => c.json({ task: tasks.show(c.req.param('id')) }))
  cli.post('/tasks/:id/wait', async (c) => {
    const input = await body(c, z.object({ me, timeoutMs: z.int().min(1).max(CLI_WAIT_SLICE_MS) }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json(await tasks.wait(c.req.param('id'), input.data, c.get('caller'), c.req.raw.signal))
  })
  cli.post('/tasks/:id/messages', async (c) => {
    const input = await body(c, CliTaskSend)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ task: await tasks.send(c.req.param('id'), input.data, c.get('caller')) })
  })
  cli.post('/tasks/:id/drop', async (c) => {
    const input = await body(c, z.object({ me }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ task: await tasks.drop(c.req.param('id'), input.data, c.get('caller')) })
  })
  cli.post('/tasks/:id/retry', async (c) => {
    const input = await body(c, CliTaskRetry)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ started: await tasks.retry(c.req.param('id'), input.data, c.get('caller')) })
  })
  cli.get('/terminals', async (c) =>
    c.json(await terminals.list({ host: c.req.query('host'), worktree: c.req.query('worktree') })),
  )
  cli.post('/terminals', async (c) => {
    const input = await body(c, CliTerminalCreate)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ made: await terminals.create(input.data, c.get('caller')) })
  })
  cli.get('/terminals/:id/output', async (c) => {
    const limit = upTo(CLI_TERMINAL_READ_MAX, c.req.query('limit'))
    if (!limit) return fail(c, 400, 'bad_request', 'The number of lines to read is not valid.')
    const mode = {
      screen: c.req.query('screen') === '1',
      history: c.req.query('history') === '1',
      host: c.req.query('host'),
    }
    return c.json({
      output: await terminals.read(c.req.param('id'), { limit, ...mode }, c.get('caller')),
    })
  })
  cli.post('/terminals/:id/wait', async (c) => {
    const input = await body(c, CliTerminalWait)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json(await terminals.wait(c.req.param('id'), input.data, c.get('caller'), c.req.raw.signal))
  })
  cli.post('/terminals/:id/input', async (c) => {
    const input = await body(c, CliTerminalSend)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json(await terminals.send(c.req.param('id'), input.data, c.get('caller'), c.req.raw.signal))
  })
  cli.post('/terminals/:id/close', async (c) => {
    const input = await body(c, z.object({ host: z.string().min(1).optional() }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ closed: await terminals.close(c.req.param('id'), input.data.host, c.get('caller')) })
  })
  if (tools) mountToolCliRoutes(cli, tools.service, tools.botOf)
  mountBrowserCliRoutes(cli as unknown as Hono, browser, approvals)
  mountComputerCliRoutes(cli as unknown as Hono, computer)
  mountVideoCliRoutes(cli as unknown as Hono, video)
  mountSceneCliRoutes(cli as unknown as Hono, scenes)
  if (knowledgeRoutes) cli.route('/knowledge', knowledgeRoutes)
  mountDesignCliRoutes(cli as unknown as Hono, design)
  mountCaptureCliRoutes(cli as unknown as Hono, capture)
  cli.all('*', (c) => fail(c, 404, 'not_found', 'Unknown command route.'))
  cli.onError((e, c) => {
    if (e instanceof DraftBusy) return c.json({ code: 'draft_busy', message: e.message }, 409)
    if (e instanceof LookupError) {
      const code = {
        400: 'bad_request',
        403: 'forbidden',
        404: 'not_found',
        502: 'orca_error',
        504: 'outcome_unknown',
      } as const
      return c.json({ code: code[e.status], message: e.message } satisfies ApiError, e.status)
    }
    const { status, body: b } = toApiError(e)
    return c.json(b, status)
  })
  return cli as unknown as Hono
}

function mountHaltRoutes(
  cli: Hono<{ Variables: { caller: CliCaller } }>,
  sessions: CliSessions,
  tasks: CliTasks,
  teamRun: CliServices['teamRun'],
  explained: <T>(id: string, work: Promise<T>) => Promise<T>,
) {
  const check = async (caller: CliCaller, me: string | undefined) => {
    if (!teamRun || !me || !caller.local) return
    const current = await teamRun(caller, me, { op: 'current' })
    if (!current || !('id' in current) || current.id)
      throw new LookupError(403, 'During a team run, ask the lead to use agent-team wrap or stop.')
  }
  const me = z.string().min(1).optional()
  cli.post('/sessions/:id/stop', async (c) => {
    const input = await body(c, CliSessionStop)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    await check(c.get('caller'), input.data.from.me)
    const id = c.req.param('id')
    return c.json({ halt: await explained(id, sessions.stop(id, input.data, c.get('caller'))) })
  })
  cli.post('/sessions/:id/close', async (c) => {
    const input = await body(c, CliSessionClose)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    await check(c.get('caller'), input.data.from.me)
    const id = c.req.param('id')
    return c.json({ halt: await explained(id, sessions.close(id, input.data, c.get('caller'))) })
  })
  cli.post('/tasks/:id/stop', async (c) => {
    const input = await body(c, z.object({ me }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    await check(c.get('caller'), input.data.me)
    return c.json(await tasks.stop(c.req.param('id'), input.data, c.get('caller')))
  })
  cli.post('/tasks/:id/close', async (c) => {
    const input = await body(c, z.object({ me }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    await check(c.get('caller'), input.data.me)
    return c.json({ task: await tasks.close(c.req.param('id'), input.data, c.get('caller')) })
  })
}

function mountProfiles(cli: Hono<{ Variables: { caller: CliCaller } }>, teams: TeamsService) {
  cli.get('/profiles', (c) => c.json(teams.profiles.list()))
  cli.get('/profiles/effective', (c) => {
    if (!c.get('caller').local) return fail(c, 403, 'forbidden', 'Member previews require local access.')
    const member = teams.snapshot().members.find((m) => m.id === c.req.query('member'))
    if (!member) return fail(c, 404, 'not_found', 'Member not found.')
    const profile = teams.profiles.resolve(member)
    return c.json({ profile, instructions: profileInstructions(member, profile) })
  })
  cli.get('/profiles/:id', (c) => {
    const id = PromptProfileId.safeParse(c.req.param('id'))
    return id.success ? c.json(teams.profiles.get(id.data)) : fail(c, 404, 'not_found', 'Unknown model profile.')
  })
}

function mountDoctor(cli: Hono<{ Variables: { caller: CliCaller } }>, teams: TeamsService) {
  cli.on(['GET', 'POST'], '/skills/doctor', async (c) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', 'Review history is available only on the local computer.')
    if (c.req.method === 'POST') {
      const q = await body(c, MarkReview)
      if (!q.success) return fail(c, 400, 'bad_request', why(q.error))
      if (!teams.maintenance.mark(q.data.name, q.data.model)) return fail(c, 400, 'bad_request', 'Unknown model.')
    }
    return c.json(teams.maintenance.doctor())
  })
}
function mountTickets(cli: Hono<{ Variables: { caller: CliCaller } }>, tickets: TicketsService, teams: TeamsService) {
  const view = (t: Ticket): CliTicket => ({
    roomId: t.roomId,
    teamId: t.teamId,
    source: t.source ?? 'manual',
    issue: t.issue,
    key: ticketKey(t),
    title: t.title,
    body: t.body,
    tag: t.tag,
    status: t.status,
    assignee: teams.snapshot().members.find((m) => m.id === t.assigneeId)?.name ?? null,
    link: t.link,
    updatedAt: t.updatedAt,
  })
  const all = () => tickets.snapshot().tickets.sort((a, b) => a.number - b.number)
  cli.get('/tickets', (c) => {
    const filter = TicketFilter.safeParse(c.req.query())
    if (!filter.success) return fail(c, 400, 'bad_request', why(filter.error))
    return c.json({
      tickets: tickets
        .snapshot(filter.data)
        .tickets.sort((a, b) => a.number - b.number)
        .map(view),
    })
  })
  cli.post('/tickets', async (c) => {
    const input = await body(c, CliTicketCreate)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    const rows = tickets.create({ ...input.data, source: input.data.issue ? 'external' : 'cli' }).tickets
    const issue = input.data.issue?.toLowerCase()
    return c.json({ ticket: view(issue ? rows.find((t) => t.issue?.toLowerCase() === issue)! : rows.at(-1)!) })
  })
  cli.on(['GET', 'PATCH'], '/tickets/:key', async (c) => {
    const n = parseTicketKey(c.req.param('key'))
    if (n === undefined) return fail(c, 400, 'bad_request', 'That is not a ticket key.')
    const find = () => all().find((t) => t.number === n)
    const found = find()
    if (!found) return fail(c, 404, 'not_found', `No such ticket: ${ticketKey({ number: n })}.`)
    if (c.req.method === 'GET') return c.json({ ticket: view(found) })
    const patch = await body(c, CliTicketUpdate)
    if (!patch.success) return fail(c, 400, 'bad_request', why(patch.error))
    tickets.patch(found.id, patch.data)
    return c.json({ ticket: view(find()!) })
  })
}
