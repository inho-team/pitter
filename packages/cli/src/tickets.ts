import {
  CliTicket,
  TicketEventCursor,
  TicketEventPage,
  TICKET_STATUSES,
  type CliTicketCreate,
  type CliTicketUpdate,
  type TicketStatus,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, bodyText, flat, json, key, text, UsageError } from './args.js'
import { call } from './client.js'
import { agentSessionId, type Io } from './io.js'
import { readIssue } from './issue.js'

const One = z.object({ ticket: CliTicket })
const Many = z.object({ tickets: z.array(CliTicket) })

const line = (t: CliTicket) => `${t.key}  ${t.status}  ${flat(t.title)}  ${t.assignee ?? 'unassigned'}\n`

const detail = (t: CliTicket) =>
  [
    `${t.key}  ${flat(t.title)}`,
    `Status: ${t.status}`,
    `Assignee: ${t.assignee ?? 'unassigned'}`,
    ...(t.tag ? [`Tag: ${flat(t.tag)}`] : []),
    ...(t.issue ? ['Issue: ' + t.issue] : []),
    ...(t.link ? [`Link: ${flat(t.link)}`] : []),
    ...(t.body ? ['', t.body] : []),
    ...(t.comments ?? []).map((c) => flat(c.authorName ?? 'Comment') + ': ' + flat(c.body)),
  ].join('\n') + '\n'

function status(s: string | undefined): TicketStatus | undefined {
  if (s === undefined) return undefined
  const found = TICKET_STATUSES.find((x) => x === s)
  if (!found) throw new UsageError(`Unknown status: ${s}`)
  return found
}

async function listTickets(argv: string[], io: Io) {
  const { values } = args(argv, { status: text, room: text, team: text, json }, 0)
  const only = status(values.status)
  const query = new URLSearchParams()
  if (only) query.set('status', only)
  if (values.room !== undefined) query.set('roomId', values.room)
  if (values.team !== undefined) query.set('teamId', values.team)
  const r = await call(io, 'GET', `/tickets${query.size ? '?' + query : ''}`, Many)
  if (values.json) io.out(`${JSON.stringify(r)}\n`)
  else io.out(r.tickets.map(line).join('') || 'No tickets.\n')
  return
}

async function activity(io: Io, id: string, after = '0', asJson = false) {
  const cursor = TicketEventCursor.safeParse(after)
  if (!cursor.success) throw new UsageError('Use an event number such as e41 with --after.')
  const page = await call(io, 'GET', '/tickets/' + id + '/events?after=' + cursor.data, TicketEventPage)
  if (asJson) return io.out(JSON.stringify(page) + '\n')
  for (const e of page.events) {
    const actor = flat(e.actor.name ?? (e.actor.kind === 'user' ? 'You' : 'Contributor'))
    const label = {
      made: 'Created ticket',
      edited: 'Edited ticket',
      status: 'Changed status',
      commented: 'Commented',
      linked: 'Changed link',
      reassigned: 'Changed assignee',
      dispatch: 'Updated bot assignment',
    }[e.kind]
    const value = e.data.body ?? e.data.title ?? (e.kind === 'status' || e.kind === 'linked' ? e.data.to : '')
    const detail = typeof value === 'string' && value ? '  ' + flat(value) : ''
    io.out(`e${e.id}  ${new Date(e.createdAt).toISOString()}  ${actor}  ${label}${detail}\n`)
  }
  if (!page.events.length) io.out('No new activity.\n')
  io.out(`${page.hasMore ? 'More events' : 'Check for updates'}: --after e${page.nextAfter}\n`)
}

export async function ticket(command: string | undefined, argv: string[], io: Io): Promise<void> {
  const me = agentSessionId(io.env)
  const show = (asJson: boolean | undefined, t: CliTicket, human: (t: CliTicket) => string) =>
    io.out(asJson ? `${JSON.stringify({ ticket: t })}\n` : human(t))
  switch (command) {
    case 'list':
      return listTickets(argv, io)
    case 'events':
    case 'show': {
      const { values, positionals } = args(argv, { after: text, json }, 1)
      const id = key(positionals[0]!)
      if (command === 'events' || values.after !== undefined) return activity(io, id, values.after, values.json)
      const r = await call(io, 'GET', `/tickets/${id}`, One)
      return show(values.json, r.ticket, detail)
    }
    case 'import': {
      const { positionals, values } = args(argv, { json }, 1)
      return show(
        values.json,
        (await call(io, 'POST', '/tickets', One, await readIssue(io, positionals[0]!))).ticket,
        line,
      )
    }
    case 'comment': {
      const { values, positionals } = args(argv, { 'body-file': text, 'reply-to': text, json }, 1)
      const path = values['body-file']
      if (!path) throw new UsageError('--body-file is required.')
      const url = '/tickets/' + key(positionals[0]!) + '/comments'
      const body = await bodyText(path, io, 'The comment is empty.')
      return show(
        values.json,
        (await call(io, 'POST', url, One, { body, me, replyTo: values['reply-to'] })).ticket,
        line,
      )
    }
    case 'create': {
      const { values } = args(
        argv,
        { title: text, tag: text, assignee: text, status: text, room: text, team: text, 'body-file': text, json },
        0,
      )
      if (!values.title?.trim()) throw new UsageError('--title is required.')
      const path = values['body-file']
      const input: CliTicketCreate = {
        me,
        title: values.title,
        tag: values.tag,
        assignee: values.assignee,
        status: status(values.status),
        roomId: values.room,
        teamId: values.team,
        ...(path === undefined
          ? {}
          : { body: await bodyText(path, io, 'The body is empty, so no ticket was created.') }),
      }
      return show(values.json, (await call(io, 'POST', '/tickets', One, input)).ticket, line)
    }
    case 'update': {
      const { values, positionals } = args(argv, { status: text, link: text, tag: text, assignee: text, json }, 1)
      const to = status(values.status)
      if ([to, values.link, values.tag, values.assignee].every((x) => x === undefined))
        throw new UsageError('A ticket change is required.')
      const patch: CliTicketUpdate = {
        me,
        tag: values.tag,
        assignee: values.assignee,
        ...(to === undefined ? {} : { status: to }),
        ...(values.link === undefined ? {} : { link: values.link }),
      }
      const r = await call(io, 'PATCH', `/tickets/${key(positionals[0]!)}`, One, patch)
      return show(values.json, r.ticket, line)
    }
    default:
      throw new UsageError(`Unknown ticket command: ${command ?? '(none)'}`)
  }
}
