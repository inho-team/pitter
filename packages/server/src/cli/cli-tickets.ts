import * as z from 'zod'
import {
  CliTicketCreate,
  CliTicketUpdate,
  TicketCommentInput,
  TicketEventCursor,
  TicketFilter,
  parseTicketKey,
  ticketKey,
  type CliTicket,
  type Ticket,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import type { CliCaller } from '../callers/cli-caller.js'
import type { TeamsService } from '../teams/teams.js'
import type { TicketsService } from '../teams/tickets.js'
import { LookupError } from '../shared/errors.js'
import { body, fail, why } from './cli-validation.js'
export function mountTickets(
  cli: Hono<{ Variables: { caller: CliCaller } }>,
  tickets: TicketsService,
  teams: TeamsService,
  botOf?: import('../channels/bot-tools.js').BotOf,
) {
  async function actor(caller: CliCaller, me?: string) {
    if (caller.external) return { authorName: 'CLI', authorKind: 'external' as const }
    if (!me) return { authorName: 'CLI', authorKind: 'user' as const }
    const authorId = await botOf?.(caller, me)
    if (!authorId) return { authorName: 'CLI', authorKind: 'system' as const }
    return { authorId, authorName: teams.member(authorId).name, authorKind: 'member' as const }
  }
  function assignment(value?: string) {
    if (value === undefined) return {}
    const members = teams.snapshot().members
    const exact = members.find((m) => m.id === value)
    if (exact) return { assigneeId: exact.id }
    const matches = members.filter((m) => m.name === value)
    if (matches.length !== 1) throw new LookupError(400, 'Unknown or ambiguous assignee. Use a member ID.')
    return { assigneeId: matches[0]!.id }
  }
  const view = (t: Ticket): CliTicket => ({
    comments: t.comments,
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
    const { assignee, me, ...fields } = input.data
    const rows = tickets.create(
      {
        ...fields,
        ...assignment(assignee),
        source: input.data.issue ? 'external' : 'cli',
      },
      await actor(c.get('caller'), me),
    ).tickets
    const issue = input.data.issue?.toLowerCase()
    return c.json({ ticket: view(issue ? rows.find((t) => t.issue?.toLowerCase() === issue)! : rows.at(-1)!) })
  })
  const lookup = (key: string) => {
    const n = parseTicketKey(key)
    if (n === undefined) throw new LookupError(400, 'That is not a ticket key.')
    const find = () => all().find((t) => t.number === n)
    const found = find()
    if (!found) throw new LookupError(404, `No such ticket: ${ticketKey({ number: n })}.`)
    return { found, find }
  }
  cli.get('/tickets/:key/events', (c) => {
    const cursor = TicketEventCursor.safeParse(c.req.query('after') ?? '0')
    if (!cursor.success) return fail(c, 400, 'bad_request', 'Use an event number such as e41.')
    const { found } = lookup(c.req.param('key'))
    return c.json(tickets.events(found.id, cursor.data))
  })
  cli.post('/tickets/:key/comments', async (c) => {
    const input = await body(c, TicketCommentInput.extend({ me: z.string().min(1).max(256).optional() }))
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    const { found, find } = lookup(c.req.param('key'))
    if ((found.comments?.length ?? 0) >= 100) throw new LookupError(400, 'Ticket comment limit reached.')
    tickets.comment(found.id, input.data.body, await actor(c.get('caller'), input.data.me), input.data.replyTo)
    return c.json({ ticket: view(find()!) })
  })
  cli.on(['GET', 'PATCH'], '/tickets/:key', async (c) => {
    const { found, find } = lookup(c.req.param('key'))
    if (c.req.method === 'GET') return c.json({ ticket: view(found) })
    const patch = await body(c, CliTicketUpdate)
    if (!patch.success) return fail(c, 400, 'bad_request', why(patch.error))
    const { assignee, me, ...fields } = patch.data
    tickets.patch(found.id, { ...fields, ...assignment(assignee) }, undefined, false, await actor(c.get('caller'), me))
    return c.json({ ticket: view(find()!) })
  })
}
