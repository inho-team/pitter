import { randomUUID } from 'node:crypto'
import { ticketKey, type Ticket, type TicketComment, type TeamsSnapshot, type Team } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

export type Actor = Pick<TicketComment, 'authorId' | 'authorName' | 'authorKind'>
export type Delivery = {
  id: string
  ticketId: string
  memberId: string
  teamId: string
  ref: NonNullable<Team['defaultSpace']>
  text: string
  author: Actor
  kind: 'comment' | 'assignment' | 'notice' | 'result'
}
export function deliveryInstruction(kind: Delivery['kind']) {
  switch (kind) {
    case 'assignment':
      return 'You are now assigned. Coordinate ongoing work with the previous owner.'
    case 'notice':
      return 'The assignment changed. Do not continue as the previous owner.'
    case 'result':
      return 'Report the result to the requester.'
    case 'comment':
      return 'Respond on the ticket only if action is needed.'
  }
}
type History = { hops: number; requester?: string; previous?: string }
const pendingSetting = 'tickets.pending.v1'
type DB = Pick<Store, 'getSetting' | 'setSetting'>
export function ticketTeam(teams: Team[], t: Ticket) {
  if (t.teamId) return teams.find((team) => team.id === t.teamId)
  const candidates = teams.filter(
    (team) =>
      team.autoStartTickets &&
      (team.pickUp === 'assigned'
        ? t.assigneeId && team.memberIds.includes(t.assigneeId)
        : team.name.trim().toLowerCase() === t.tag.trim().toLowerCase()),
  )
  return candidates.length === 1 ? candidates[0] : undefined
}

export const pendingDeliveries = (db: DB) => db.getSetting<Delivery[]>(pendingSetting, [])
export function acknowledge(db: DB, id: string) {
  db.setSetting(
    pendingSetting,
    pendingDeliveries(db).filter((x) => x.id !== id),
  )
}

// Called in the same SQLite transaction as the ticket. Only the originating host dispatches.
export function stage(
  db: DB,
  roster: TeamsSnapshot,
  t: Ticket,
  old: Ticket | undefined,
  author: Actor,
  comment?: TicketComment,
) {
  if (t.source === 'external' || t.issue || author.authorKind === 'external' || author.authorKind === 'system')
    return false
  if (t.question) return false
  if (!comment && old && unchanged(t, old)) return true
  const history = record(db, t, old, author)
  if (history.hops > 4 || (comment && t.status === 'done')) return false
  const team = ticketTeam(roster.teams, t)
  const ref = t.workspace ?? team?.defaultSpace
  if (!team?.autoStartTickets || !ref) return true
  const targets = recipients(t, old, team, history, author, comment)
  const pending = pendingDeliveries(db)
  const text = deliveryText(t, old, comment)
  for (const [memberId, kind] of targets) {
    pending.push({ id: randomUUID(), memberId, ticketId: t.id, teamId: team.id, ref, kind, text, author })
  }
  if (targets.size) db.setSetting(pendingSetting, pending)
  return true
}

function deliveryText(t: Ticket, old?: Ticket, comment?: TicketComment) {
  const answers =
    old?.question && comment?.replyTo === old.question.eventId
      ? t.comments?.filter((c) => c.replyTo === old.question?.eventId && c.authorKind === 'user').map((c) => c.body)
      : undefined
  return [ticketKey(t) + ' · ' + t.title, ...(answers ?? [comment?.body])].filter(Boolean).join('\n')
}

function unchanged(t: Ticket, old: Ticket) {
  return t.assigneeId === old.assigneeId && t.status === old.status
}

function record(db: DB, t: Ticket, old: Ticket | undefined, author: Actor) {
  const changed = t.assigneeId !== old?.assigneeId
  const historyKey = 'tickets.chain.' + t.id
  const history = db.getSetting<History>(historyKey, { hops: 0 })
  if (!old && author.authorId) history.requester = author.authorId
  if (changed && old?.assigneeId) history.previous = old.assigneeId
  history.hops = author.authorKind === 'user' ? 0 : history.hops + 1
  db.setSetting(historyKey, history)
  return history
}

type Add = (id: string | null | undefined, kind: Delivery['kind']) => void
function changes(t: Ticket, old: Ticket | undefined, team: Team, history: History, add: Add) {
  const changed = t.assigneeId !== old?.assigneeId
  const status = old && t.status !== old.status
  if (changed) {
    add(old?.assigneeId, 'notice')
    // The initial todo assignment already goes through ticketPickup and its lease.
    if (t.status !== 'done' && (t.status !== 'todo' || t.thread || t.session || t.runId))
      add(t.assigneeId, 'assignment')
  }
  if (status && (t.status === 'review' || t.status === 'done')) {
    add(history.requester ?? team.leadId, 'result')
    add(history.previous, 'result')
    if (t.status === 'review' && !changed) add(t.assigneeId, 'result')
  }
}

function recipients(
  t: Ticket,
  old: Ticket | undefined,
  team: Team,
  history: History,
  author: Actor,
  comment?: TicketComment,
) {
  const targets = new Map<string, Delivery['kind']>()
  const add = (id: string | null | undefined, kind: Delivery['kind']) => {
    if (id && id !== author.authorId && team.memberIds.includes(id)) targets.set(id, kind)
  }
  if (comment) {
    add(t.assigneeId ?? team.leadId, 'comment')
    for (const id of comment.mentions ?? []) add(id, 'comment')
    add(t.comments?.find((c) => c.id === comment.replyTo)?.authorId, 'comment')
    add(history.requester, 'comment')
    add(history.previous, 'comment')
  } else {
    changes(t, old, team, history, add)
  }
  return targets
}
