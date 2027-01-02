import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import {
  TicketComments,
  type TicketDecisions,
  mentions,
  type TeamsSnapshot,
  parseTicketKey,
  matchesTicket,
  type TicketFilter,
  type Ticket,
  type TicketInput,
  type TicketPatch,
  type TicketsSnapshot,
} from '@pitter/protocol'
import { ticketChanges } from '../storage/ticket-activity.js'
import { activityActor, commentActivity, type Activity } from '../storage/ticket-events.js'
import type { Store } from '../storage/store.js'
import { applyQuestion, guardQuestion } from './ticket-questions.js'
import { stage, type Actor } from './ticket-delivery.js'
import { LookupError } from '../shared/errors.js'
import { TeamBadInput, TeamNotFound } from './teams.js'

type DocStore = Pick<
  Store,
  'tickets' | 'ticketEvents' | 'counters' | 'transaction' | 'afterCommit' | 'getSetting' | 'setSetting'
>
/** A command that may be repeated when its answer was lost. digest tells whether it still asks for the same tickets. */
type Request = { id: string; digest: string }
type Filed = Request & { tickets: string[] }
const filedSetting = 'tickets.filed.v1'
const FILED_MAX = 200
/** Checks the assignee (whether the member exists). */
type Members = { member(id: string): unknown; snapshot?(): TeamsSnapshot }

/**
 * Tickets (Pitter's own state). Numbers are kept in the counters table so deleted numbers are not reused.
 * Every change announces a snapshot via 'tickets', and 'ticketEvent' (TicketEvent) for workflows.
 */
export class TicketsService extends EventEmitter {
  private tickets: Ticket[]
  start?: (id: string, delegate?: boolean) => void
  private next: number

  constructor(
    private readonly store: DocStore,
    private readonly members: Members,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
  ) {
    super()
    this.tickets = this.load()
    const saved = store.counters.list().find((c) => c.id === 'ticket')
    this.next = Math.max(saved?.next ?? 1, ...this.tickets.map((t) => t.number + 1))
  }

  events(id: string, after = 0) {
    this.ticket(id)
    return this.store.ticketEvents.page(id, after)
  }

  private load() {
    return this.store.tickets.list().map((t) => ({ ...t, ...this.store.ticketEvents.cursors(t.id) }))
  }

  reload() {
    this.tickets = this.load()
    this.next = Math.max(
      this.next,
      ...this.tickets.map((t) => t.number + 1),
      this.store.counters.list().find((c) => c.id === 'ticket')?.next ?? 1,
    )
    this.changed()
  }

  snapshot(filter?: TicketFilter): TicketsSnapshot {
    const rows = filter ? this.tickets.filter((t) => matchesTicket(t, filter)) : this.tickets
    return { tickets: rows.map((t) => ({ ...t })) }
  }

  create(input: TicketInput, actor: Actor = { authorKind: 'user' }): TicketsSnapshot {
    if (input.issue && this.tickets.some((t) => t.issue?.toLowerCase() === input.issue?.toLowerCase()))
      return this.snapshot()
    this.insert([input], true, actor)
    return this.snapshot()
  }

  /** Creates all of them or none. Repeating a request gives the tickets of the first time. */
  createSet(inputs: TicketInput[], actor: Actor, request: Request): Ticket[] {
    return this.filed(request) ?? this.insert(inputs, true, actor, request)
  }

  /** The tickets this request already created. undefined if it created none. */
  filed(request: Request): Ticket[] | undefined {
    const known = this.store.getSetting<Filed[]>(filedSetting, []).find((f) => f.id === request.id)
    if (!known) return undefined
    if (known.digest !== request.digest)
      throw new LookupError(400, 'Same request ID, but the tickets differ from the first time. No ticket was created.')
    const found = known.tickets.flatMap((id) => this.find(id) ?? [])
    if (found.length !== known.tickets.length)
      throw new LookupError(
        409,
        'This request already created its tickets, and some were deleted since. Check the ticket list.',
      )
    return found
  }

  /** The signed relay dispatches its own task. Do not start another workflow on its behalf. */
  trackExternal(title: string, source: string): Ticket {
    return this.insert([{ title, source: 'external', body: 'External assistant: ' + source }], false)[0]!
  }

  private insert(
    inputs: TicketInput[],
    trigger: boolean,
    actor: Actor = { authorKind: 'external' },
    request?: Request,
  ): Ticket[] {
    for (const input of inputs) this.checkAssignee(input.assigneeId)
    const made: Ticket[] = []
    for (const input of inputs) made.push(this.draft(input, this.next + made.length, [...this.tickets, ...made]))
    const silent = new Set<Ticket>()
    this.store.transaction(() => {
      for (const ticket of made) {
        if (this.members.snapshot && !stage(this.store, this.members.snapshot(), ticket, undefined, actor))
          silent.add(ticket)
        this.save(ticket, ticketChanges(undefined, ticket, activityActor(actor)))
      }
      this.store.counters.save('ticket', { id: 'ticket', next: this.next + made.length }, 0)
      if (request) this.remember({ ...request, tickets: made.map((t) => t.id) })
    })
    this.next += made.length
    this.tickets.push(...made)
    this.changed()
    for (const ticket of made) {
      if (silent.has(ticket)) continue
      if (trigger) this.emit('ticketEvent', { kind: 'created', ticket })
      if (ticket.assigneeId && actor.authorId !== ticket.assigneeId)
        this.emit('ticketEvent', { kind: 'assigned', ticket })
    }
    // Pickup may already have moved them.
    return made.map((t) => this.find(t.id) ?? t)
  }

  private draft(input: TicketInput, number: number, others: Ticket[]): Ticket {
    const at = this.now()
    const status = input.status ?? 'todo'
    if (status === 'needs_you') throw new TeamBadInput('Ask a question on an existing ticket first.')
    return {
      id: this.newId(),
      number,
      ...(input.workspace ? { workspace: input.workspace } : {}),
      ...(input.issue ? { issue: input.issue } : {}),
      ...(input.roomId ? { roomId: input.roomId } : {}),
      ...(input.teamId ? { teamId: input.teamId } : {}),
      ...(input.source ? { source: input.source } : {}),
      title: input.title,
      body: input.body ?? '',
      tag: input.tag ?? '',
      status,
      assigneeId: input.assigneeId ?? null,
      link: input.link ?? '',
      // A new ticket goes to the bottom of its column.
      order: Math.max(-1, ...others.filter((t) => t.status === status).map((t) => t.order)) + 1,
      createdAt: at,
      updatedAt: at,
    }
  }

  private remember(filed: Filed) {
    const all = [...this.store.getSetting<Filed[]>(filedSetting, []), filed]
    this.store.setSetting(filedSetting, all.slice(-FILED_MAX))
  }

  dispatchState(id: string, state: Pick<Ticket, 'thread' | 'session' | 'dispatch' | 'runId'>) {
    const ticket = this.find(id)
    if (!ticket) return
    const next = { ...ticket, ...state, updatedAt: this.now() }
    if (!state.dispatch) delete next.dispatch
    this.replace(next, ticketChanges(ticket, next, { kind: 'system' }))
    this.changed()
  }

  findKey(key: string) {
    const number = parseTicketKey(key)
    return this.tickets.find((t) => t.number === number)
  }
  find(id: string): Ticket | undefined {
    return this.tickets.find((x) => x.id === id)
  }

  /** by: id of the workflow run that made this change (so it does not trigger itself). */
  patch(
    id: string,
    p: TicketPatch,
    by?: string,
    automatic = false,
    source: Actor | 'pickup' = by ? { authorKind: 'member' } : { authorKind: 'user' },
  ): TicketsSnapshot {
    const t = this.ticket(id)
    guardQuestion(t, p.status)
    this.checkAssignee(p.assigneeId)
    // When only the column changes with no order, put it at the bottom of the new column (do not carry over the order from the old one).
    const order =
      p.status && p.status !== t.status && p.order === undefined
        ? Math.max(-1, ...this.tickets.filter((x) => x.status === p.status).map((x) => x.order)) + 1
        : (p.order ?? t.order)
    const next: Ticket = { ...t, ...p, order, updatedAt: this.now() }
    // Pickup keeps its existing routing rules but is not a manual edit in the activity feed.
    const actor: Actor = source === 'pickup' ? { authorKind: 'user' } : source
    const author: Activity['actor'] = by
      ? { kind: 'workflow', id: by }
      : source === 'pickup' || automatic
        ? { kind: 'system' }
        : activityActor(actor)
    const silent = this.replace(next, ticketChanges(t, next, author), t, actor)
    this.changed()
    if (silent) return this.snapshot()
    const tag = by ? { by } : {}
    if (!automatic && next.status !== t.status) this.emit('ticketEvent', { kind: 'status', ticket: next, ...tag })
    if (next.assigneeId && next.assigneeId !== actor.authorId && next.assigneeId !== t.assigneeId)
      this.emit('ticketEvent', { kind: 'assigned', ticket: next, ...tag })
    return this.snapshot()
  }

  comment(
    id: string,
    body: string,
    author: string | Actor,
    replyTo?: string,
    ask?: TicketDecisions,
    answerTo?: string,
  ) {
    const actor: Actor = typeof author === 'string' ? { authorName: author, authorKind: 'system' } : author
    const t = this.ticket(id)
    const updatedAt = this.now()
    if (answerTo && (answerTo !== t.question?.eventId || (replyTo && replyTo !== answerTo)))
      throw new TeamBadInput('The question changed. Check the ticket and answer again.')
    if (replyTo && !t.comments?.some((c) => c.id === replyTo))
      throw new TeamBadInput('Choose a comment on this ticket.')
    const targets = mentions(body, this.members.snapshot?.().members ?? [], false)
    const comments = TicketComments.safeParse([
      ...(t.comments ?? []),
      {
        id: this.newId(),
        createdAt: updatedAt,
        ...actor,
        body,
        ...(replyTo ? { replyTo } : {}),
        ...(targets.length ? { mentions: targets } : {}),
      },
    ])
    if (!comments.success) throw new TeamBadInput('Check the comment or the ticket comment limit.')
    const ticket = { ...t, comments: comments.data, updatedAt }
    const comment = comments.data.at(-1)!
    applyQuestion(ticket, comment, ask)
    const events = [...ticketChanges(t, ticket, activityActor(actor)), commentActivity(comment)]
    const silent = this.replace(ticket, events, t, actor, comment)
    this.changed()
    if (!silent && ticket.status !== t.status) this.emit('ticketEvent', { kind: 'status', ticket })
    this.emit('ticketEvent', { kind: 'comment', ticket, comment, silent })
    return this.snapshot()
  }

  delete(id: string): TicketsSnapshot {
    this.ticket(id)
    this.store.tickets.delete(id)
    this.tickets = this.tickets.filter((t) => t.id !== id)
    return this.changed()
  }

  /** When a member is deleted, their tickets go back to unassigned. */
  unassign(memberId: string): void {
    const mine = this.tickets.filter((t) => t.assigneeId === memberId)
    if (mine.length === 0) return
    const next = this.tickets.map((t) =>
      t.assigneeId === memberId ? { ...t, assigneeId: null, updatedAt: this.now() } : t,
    )
    for (const [i, t] of next.entries())
      if (t !== this.tickets[i]) this.save(t, ticketChanges(this.tickets[i], t, { kind: 'system' }))
    this.store.afterCommit(() => {
      this.tickets = next
      this.changed()
    })
  }

  private checkAssignee(id: string | null | undefined): void {
    if (!id) return
    try {
      this.members.member(id)
    } catch {
      throw new TeamBadInput(`Unknown member: ${id}`)
    }
  }

  private ticket(id: string): Ticket {
    const t = this.tickets.find((x) => x.id === id)
    if (!t) throw new TeamNotFound('Ticket', id)
    return t
  }

  private replace(
    t: Ticket,
    events: Activity[],
    old?: Ticket,
    actor?: Actor,
    comment?: import('@pitter/protocol').TicketComment,
  ) {
    let silent = false
    this.store.transaction(() => {
      this.save(t, events)
      if (old && actor && this.members.snapshot)
        silent = !stage(this.store, this.members.snapshot(), t, old, actor, comment)
    })
    this.tickets = this.tickets.map((x) => (x.id === t.id ? t : x))
    return silent
  }

  private save(t: Ticket, events: Activity[]): void {
    const document = { ...t }
    delete document.lastEventId
    delete document.othersLastEventId
    this.store.tickets.save(t.id, document, t.createdAt)
    for (const event of events) this.store.ticketEvents.append(t.id, event)
    Object.assign(t, this.store.ticketEvents.cursors(t.id))
  }

  private changed(): TicketsSnapshot {
    const snap = this.snapshot()
    this.emit('tickets', snap)
    return snap
  }
}
