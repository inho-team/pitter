import { createHash } from 'node:crypto'
import * as z from 'zod'
import {
  CliTicketCreate,
  CliTicketSet,
  CliTicketUpdate,
  TicketCommentInput,
  TicketDecisions,
  TicketEventCursor,
  TicketFilter,
  parseTicketKey,
  ticketKey,
  type CliTicket,
  type CliTicketRow,
  type Ticket,
  type TicketInput,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import type { BotOf } from '../channels/bot-tools.js'
import { allow, type CliCaller } from '../callers/cli-caller.js'
import type { CliLookup } from '../callers/cli-lookup.js'
import type { TeamsService } from '../teams/teams.js'
import type { TicketsService } from '../teams/tickets.js'
import { LookupError } from '../shared/errors.js'
import { body, fail, why } from './cli-validation.js'

/** The channel the calling session works in. undefined if it is not exactly one. */
export type RoomOf = (caller: CliCaller, me: string) => Promise<string | undefined>
type Services = {
  tickets: TicketsService
  teams: TeamsService
  lookup: Pick<CliLookup, 'worktree' | 'hosts'>
  botOf: BotOf | undefined
  roomOf: RoomOf | undefined
}

const digest = (rows: CliTicketRow[]) => createHash('sha256').update(JSON.stringify(rows)).digest('hex')

/** Names the ticket in the file, counting from 1 like a person does. */
const whyRow = (e: z.ZodError) =>
  why(e).replaceAll(/(^|; )rows\.(\d+)[. ]/g, (_, before: string, i: string) => `${before}Row ${Number(i) + 1}: `)

export function mountTickets(
  cli: Hono<{ Variables: { caller: CliCaller } }>,
  { tickets, teams, lookup, botOf, roomOf }: Services,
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
  /** A bot assigned to the ticket starts there, so the caller needs access to that device. */
  async function location(caller: CliCaller, worktreeId: string | undefined, host: string | undefined) {
    if (worktreeId === undefined) {
      if (host !== undefined) throw new LookupError(400, 'Choose a worktree along with the device.')
      return {}
    }
    const found = await lookup.worktree(worktreeId, host)
    allow(caller, found)
    return { workspace: { hostId: found.hostId, worktreeId: found.id } }
  }
  const origin = async (caller: CliCaller, me: string | undefined) => {
    const roomId = me && !caller.external ? await roomOf?.(caller, me) : undefined
    return roomId ? { roomId } : {}
  }
  /** Rows of one command usually share a worktree, so each one is looked up once. */
  function resolver(caller: CliCaller) {
    const places = new Map<string, ReturnType<typeof location>>()
    return async ({ assignee, worktreeId, host, ...fields }: CliTicketRow) => {
      const key = JSON.stringify([worktreeId, host])
      const place = places.get(key) ?? location(caller, worktreeId, host)
      places.set(key, place)
      const workspace = await place
      return { ...fields, ...assignment(assignee), ...workspace }
    }
  }
  const hostName = (id: string, caller: CliCaller) => lookup.hosts(caller).find((h) => h.id === id)?.name ?? id
  const view = (t: Ticket, caller: CliCaller): CliTicket => ({
    comments: t.comments,
    question: t.question,
    waitingAsk: t.waitingAsk,
    roomId: t.roomId,
    teamId: t.teamId,
    source: t.source ?? 'manual',
    issue: t.issue,
    ...(t.workspace ? { workspace: { ...t.workspace, host: hostName(t.workspace.hostId, caller) } } : {}),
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
        .map((t) => view(t, c.get('caller'))),
    })
  })
  cli.post('/tickets', async (c) => {
    const input = await body(c, CliTicketCreate)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    const { me, issue, ...row } = input.data
    const caller = c.get('caller')
    const fields = await resolver(caller)(row)
    const rows = tickets.create(
      {
        ...(await origin(caller, me)),
        ...fields,
        ...(issue ? { issue } : {}),
        source: issue ? 'external' : 'cli',
      },
      await actor(caller, me),
    ).tickets
    const made = issue ? rows.find((t) => t.issue?.toLowerCase() === issue.toLowerCase())! : rows.at(-1)!
    return c.json({ ticket: view(made, caller) })
  })
  cli.post('/tickets/set', async (c) => {
    const input = await body(c, CliTicketSet)
    if (!input.success) return fail(c, 400, 'bad_request', whyRow(input.error))
    const { me, rows, requestId } = input.data
    const caller = c.get('caller')
    const request = { id: requestId, digest: digest(rows) }
    const reply = (made: Ticket[]) => c.json({ tickets: made.map((t) => view(t, caller)) })
    // Answer a repeated request first. Its worktree or assignee may be gone by now.
    const known = tickets.filed(request)
    if (known) return reply(known)
    const from = await origin(caller, me)
    const inputs: TicketInput[] = []
    const results = await Promise.allSettled(rows.map(resolver(caller)))
    for (const [i, result] of results.entries()) {
      if (result.status === 'fulfilled') inputs.push({ ...from, ...result.value, source: 'cli' })
      else if (result.reason instanceof LookupError)
        throw new LookupError(result.reason.status, `Row ${i + 1}: ${result.reason.message}`)
      else throw result.reason
    }
    return reply(tickets.createSet(inputs, await actor(caller, me), request))
  })
  const ticketOf = (key: string) => {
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
    const { found } = ticketOf(c.req.param('key'))
    return c.json(tickets.events(found.id, cursor.data))
  })
  cli.post('/tickets/:key/comments', async (c) => {
    const input = await body(
      c,
      TicketCommentInput.extend({ ask: TicketDecisions.optional(), me: z.string().min(1).max(256).optional() }),
    )
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    const { found, find } = ticketOf(c.req.param('key'))
    if ((found.comments?.length ?? 0) >= 100) throw new LookupError(400, 'Ticket comment limit reached.')
    const { ask, replyTo, me, body: message } = input.data
    if (ask && replyTo) throw new LookupError(400, 'Ask a new question without a reply target.')
    tickets.comment(found.id, message, await actor(c.get('caller'), me), replyTo, ask)
    return c.json({ ticket: view(find()!, c.get('caller')) })
  })
  cli.on(['GET', 'PATCH'], '/tickets/:key', async (c) => {
    const { found, find } = ticketOf(c.req.param('key'))
    if (c.req.method === 'GET') return c.json({ ticket: view(found, c.get('caller')) })
    const patch = await body(c, CliTicketUpdate)
    if (!patch.success) return fail(c, 400, 'bad_request', why(patch.error))
    const { assignee, worktreeId, host, me, ...fields } = patch.data
    const caller = c.get('caller')
    const place = await location(caller, worktreeId, host)
    const change = { ...fields, ...assignment(assignee), ...place }
    tickets.patch(found.id, change, undefined, false, await actor(caller, me))
    return c.json({ ticket: view(find()!, caller) })
  })
}
