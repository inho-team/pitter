import {
  CLI_TICKETS_MAX,
  CliTicket,
  TicketEventCursor,
  TicketEventPage,
  TICKET_STATUSES,
  TicketDecisions,
  type CliTicketCreate,
  type CliTicketSet,
  type CliTicketUpdate,
  type TicketStatus,
} from '@pitter/protocol'
import { parseArgs } from 'node:util'
import * as z from 'zod'
import { args, bodyText, filled, flat, json, key, requestId, text, UsageError } from './args.js'
import { call } from './client.js'
import { agentSessionId, type Io } from './io.js'
import { readIssue } from './issue.js'
import { post } from './messages.js'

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
    ...(t.workspace ? [`Device: ${flat(t.workspace.host)}`, `Worktree: ${flat(t.workspace.worktreeId)}`] : []),
    ...(t.body ? ['', t.body] : []),
    ...(t.question?.decisions.map((d) => flat(d.prompt) + ' ' + d.options.map((o) => flat(o.label)).join(' / ')) ?? []),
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
  const only = values.status === 'needs_you' ? values.status : status(values.status)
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

const shower = (io: Io) => (asJson: boolean | undefined, t: CliTicket, human: (t: CliTicket) => string) =>
  io.out(asJson ? `${JSON.stringify({ ticket: t })}\n` : human(t))

/** Looking up a worktree asks every connected device. */
const PLACE_MS = 30_000
const place = { worktree: text, host: text }
function placeOf(values: { worktree?: string; host?: string }) {
  const worktreeId = filled('worktree', values.worktree)
  const host = filled('host', values.host)
  if (host !== undefined && worktreeId === undefined) throw new UsageError('Use --host together with --worktree.')
  return { worktreeId, host }
}

const shared = { tag: text, assignee: text, status: text, room: text, team: text, ...place }
async function create(argv: string[], io: Io) {
  const { values } = args(argv, { title: text, 'body-file': text, file: text, retry: text, ...shared, json }, 0)
  const defaults = {
    tag: values.tag,
    assignee: values.assignee,
    status: status(values.status),
    roomId: values.room,
    teamId: values.team,
  }
  const path = values['body-file']
  if (values.file !== undefined) {
    if (values.title !== undefined || path !== undefined)
      throw new UsageError('With --file, give the title and body of each ticket in the file.')
    const at = { worktreeId: filled('worktree', values.worktree), host: filled('host', values.host) }
    return createSet(values.file, { ...defaults, ...at }, values, io)
  }
  if (values.retry !== undefined) throw new UsageError('Use --retry together with --file.')
  if (!values.title?.trim()) throw new UsageError('--title is required.')
  const input: CliTicketCreate = {
    me: agentSessionId(io.env),
    title: values.title,
    ...defaults,
    ...placeOf(values),
    ...(path === undefined ? {} : { body: await bodyText(path, io, 'The body is empty, so no ticket was created.') }),
  }
  const r = await call(io, 'POST', '/tickets', One, input, input.worktreeId === undefined ? undefined : PLACE_MS)
  shower(io)(values.json, r.ticket, line)
}

type Defaults = Omit<CliTicketSet['rows'][number], 'title' | 'body'>
/** A ticket in the file uses the names of the flags. The server checks the values and names the row that is wrong. */
function rowOf(row: unknown, index: number, defaults: Defaults) {
  if (typeof row !== 'object' || row === null || Array.isArray(row))
    throw new UsageError(`Row ${index + 1}: expected an object with a title.`)
  const names = new Map(Object.entries({ room: 'roomId', team: 'teamId', worktree: 'worktreeId' }))
  const own = Object.fromEntries(
    Object.entries(row).map(([name, value]) => [names.get(name) ?? name, value as unknown]),
  )
  const merged: Record<string, unknown> = { ...defaults, ...own }
  // A shared --host only narrows down worktrees. A ticket without one does not need it.
  if (merged.worktreeId === undefined && own.host === undefined) delete merged.host
  return merged
}

async function createSet(path: string, defaults: Defaults, values: { retry?: string; json?: boolean }, io: Io) {
  const raw = await bodyText(path, io, 'The file is empty, so no ticket was created.')
  let rows: unknown
  try {
    rows = JSON.parse(raw)
  } catch {
    throw new UsageError('The ticket file is not valid JSON.')
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > CLI_TICKETS_MAX)
    throw new UsageError(`Expected a JSON array of 1 to ${CLI_TICKETS_MAX} tickets.`)
  const input = {
    // Decided before sending, so that the same request can be repeated even if the response is lost.
    requestId: values.retry === undefined ? io.uuid() : requestId(values.retry),
    me: agentSessionId(io.env),
    rows: rows.map((row, i) => rowOf(row, i, defaults)),
  }
  const r = await post(io, '/tickets/set', Many, input, {
    timeoutMs: PLACE_MS,
    again: values.retry !== undefined,
    check: 'pitter ticket list',
    told: true,
  })
  io.out(values.json ? `${JSON.stringify(r)}\n` : r.tickets.map(line).join(''))
}

async function update(argv: string[], io: Io) {
  const options = {
    title: text,
    'body-file': text,
    status: text,
    link: text,
    tag: text,
    assignee: text,
    ...place,
    json,
  }
  const { values, positionals } = args(argv, options, 1)
  const path = values['body-file']
  const { status: to, link, tag, assignee } = values
  const change = { title: filled('title', values.title), status: status(to), link, tag, assignee, ...placeOf(values) }
  if (path === undefined && Object.values(change).every((x) => x === undefined))
    throw new UsageError('A ticket change is required.')
  const patch: CliTicketUpdate = {
    me: agentSessionId(io.env),
    ...change,
    ...(path === undefined ? {} : { body: await bodyText(path, io, 'The body is empty, so nothing was changed.') }),
  }
  const limit = patch.worktreeId === undefined ? undefined : PLACE_MS
  const r = await call(io, 'PATCH', `/tickets/${key(positionals[0]!)}`, One, patch, limit)
  shower(io)(values.json, r.ticket, line)
}

function questions(argv: string[]) {
  const options = {
    comment: text,
    ask: { ...text, multiple: true },
    option: { ...text, multiple: true },
    recommended: { ...text, multiple: true },
    multi: { type: 'boolean', multiple: true },
    json,
  } as const
  const { values, positionals } = args(argv, options, 1)
  const decisions: TicketDecisions = []
  const { tokens } = parseArgs({ args: argv, options, tokens: true, allowPositionals: true })
  for (const token of tokens) {
    if (token.kind !== 'option' || token.name === 'comment' || token.name === 'json') continue
    const value = token.value ?? ''
    if (token.name === 'ask') {
      decisions.push({ prompt: value, options: [] })
      continue
    }
    const current = decisions.at(-1)
    if (!current) throw new UsageError('Give --ask before its options.')
    if (token.name === 'multi') current.multi = true
    if (token.name === 'recommended') {
      if (!/^[1-8]$/.test(value) || current.recommended !== undefined)
        throw new UsageError('Choose one option number starting at 1.')
      current.recommended = Number(value) - 1
    }
    if (token.name === 'option') {
      const [label, ...detail] = value.split('|')
      current.options.push({ label: label!, ...(detail.length ? { detail: detail.join('|') } : {}) })
    }
  }
  const ask = TicketDecisions.safeParse(decisions)
  if (!ask.success || !values.comment?.trim())
    throw new UsageError('Provide --comment and one to five distinct questions with up to eight options each.')
  return { id: key(positionals[0]!), body: values.comment, ask: ask.data, json: values.json }
}

export async function ticket(command: string | undefined, argv: string[], io: Io): Promise<void> {
  const me = agentSessionId(io.env)
  const show = shower(io)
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
    case 'ask': {
      const { id, body, ask, json: asJson } = questions(argv)
      const result = await call(io, 'POST', '/tickets/' + id + '/comments', One, { body, ask, me })
      return show(asJson, result.ticket, line)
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
    case 'create':
      return create(argv, io)
    case 'update':
      return update(argv, io)
    default:
      throw new UsageError(`Unknown ticket command: ${command ?? '(none)'}`)
  }
}
