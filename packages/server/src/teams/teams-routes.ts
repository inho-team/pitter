import { SummaryError } from './personal.js'
import {
  ApprovedSummary,
  AssistantPatch,
  ProfileAdapter,
  PromptProfileId,
  MemberInput,
  MemberPatch,
  TeamInput,
  TeamPatch,
  TicketCommentInput,
  TicketEventCursor,
  TicketFilter,
  TicketInput,
  TicketPatch,
  type ApiError,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import * as z from 'zod'
import { toApiError } from '../shared/http.js'
import { TeamBadInput, TeamNotFound, type TeamsService } from './teams.js'
import type { TicketsService } from './tickets.js'

/** Shared by the team and workflow routes. Turns errors into answers for the screen. */
export const run = async (c: Context, fn: () => unknown) => {
  try {
    return c.json((await fn()) as object)
  } catch (e) {
    if (e instanceof TeamBadInput || e instanceof SummaryError)
      return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
    if (e instanceof TeamNotFound) return c.json({ code: 'not_found', message: e.message } satisfies ApiError, 404)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }
}
/** Reads the request body according to its schema. */
export const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
  const r = schema.safeParse(await c.req.json().catch(() => null))
  if (!r.success) throw new TeamBadInput(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
  return r.data
}
export const id = (c: Context) => c.req.param('id')!

/** REST for teams, members and tickets. All return the full snapshot after the change. Phones (device cookie) use it too. */
export function mountTeamsRoutes(
  app: Hono,
  teams: TeamsService,
  tickets: TicketsService,
  unlocked?: (c: Context) => boolean,
): void {
  app.use('/api/v1/profiles', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (unlocked && !unlocked(c))
      return c.json({ code: 'locked', message: 'The remote admin lock must be opened.' }, 403)
    await next()
  })
  app.get('/api/v1/profiles', (c) => run(c, () => teams.profiles.list()))
  app.patch('/api/v1/profiles', (c) =>
    run(c, async () => {
      const change = await body(c, z.strictObject({ id: PromptProfileId, adapter: ProfileAdapter.nullable() }))
      return teams.profiles.save(change.id, change.adapter)
    }),
  )
  app.get('/api/v1/teams', (c) => run(c, () => teams.snapshot()))
  app.post('/api/v1/teams', async (c) => run(c, async () => teams.createTeam(await body(c, TeamInput))))
  app.patch('/api/v1/teams/:id', (c) => run(c, async () => teams.patchTeam(id(c), await body(c, TeamPatch))))
  app.delete('/api/v1/teams/:id', (c) => run(c, () => teams.deleteTeam(id(c))))
  app.post('/api/v1/members', (c) => run(c, async () => teams.createMember(await body(c, MemberInput))))
  app.patch('/api/v1/members/:id', (c) => run(c, async () => teams.patchMember(id(c), await body(c, MemberPatch))))
  app.delete('/api/v1/members/:id', (c) => run(c, () => teams.deleteMember(id(c))))
  app.patch('/api/v1/assistant', (c) => run(c, async () => teams.patchAssistant(await body(c, AssistantPatch))))
  app.post('/api/v1/assistant/new', async (c) => {
    const raw = await c.req.text()
    const input = z
      .strictObject({ summary: ApprovedSummary.optional() })
      .safeParse(raw ? await c.req.json().catch(() => null) : {})
    if (!input.success) return c.json({ code: 'bad_request', message: 'Check the conversation summary.' }, 400)
    if (input.data.summary && unlocked && !unlocked(c))
      return c.json({ code: 'locked', message: 'The remote admin lock must be opened.' }, 403)
    return run(c, () => teams.renewAssistant(input.data.summary))
  })
  app.get('/api/v1/tickets', (c) =>
    run(c, () => {
      const filter = TicketFilter.safeParse(c.req.query())
      if (!filter.success) throw new TeamBadInput('Invalid ticket filter.')
      return tickets.snapshot(filter.data)
    }),
  )
  app.get('/api/v1/tickets/:id/events', (c) =>
    run(c, () => {
      const cursor = TicketEventCursor.safeParse(c.req.query('after') ?? '0')
      if (!cursor.success) throw new TeamBadInput('Enter a valid event number.')
      return tickets.events(id(c), cursor.data)
    }),
  )
  app.post('/api/v1/tickets', (c) => run(c, async () => tickets.create(await body(c, TicketInput))))
  app.post('/api/v1/tickets/:id/start', (c) => {
    if (unlocked && !unlocked(c))
      return c.json({ code: 'locked', message: 'The remote admin lock must be opened.' }, 403)
    return run(c, () => {
      if (!tickets.start) throw new TeamBadInput('Ticket pickup unavailable.')
      tickets.start(id(c), c.req.query('delegate') === '1')
      return tickets.snapshot()
    })
  })
  app.patch('/api/v1/tickets/:id', (c) => run(c, async () => tickets.patch(id(c), await body(c, TicketPatch))))
  app.post('/api/v1/tickets/:id/comments', (c) =>
    run(c, async () => {
      const input = await body(c, TicketCommentInput.extend({ answerTo: TicketCommentInput.shape.replyTo }))
      return tickets.comment(
        id(c),
        input.body,
        { authorKind: 'user', authorName: 'Pitter' },
        input.replyTo,
        undefined,
        input.answerTo,
      )
    }),
  )
  app.delete('/api/v1/tickets/:id', (c) => run(c, () => tickets.delete(id(c))))
}
