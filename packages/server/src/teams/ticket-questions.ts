import type { Ticket, TicketComment, TicketDecisions } from '@pitter/protocol'
import { TeamBadInput } from './teams.js'

export function applyQuestion(ticket: Ticket, comment: TicketComment, ask?: TicketDecisions) {
  if (ask) return openQuestion(ticket, comment, ask)
  const q = ticket.question
  if (!q || ticket.issue || ticket.source === 'external' || comment.authorKind !== 'user') return
  if (comment.replyTo && comment.replyTo !== q.eventId) return
  const lines = comment.body.split('\n')
  const rest = q.decisions.filter(
    (d) => !lines.some((line) => line.startsWith(d.prompt + ' → ') && line.slice(d.prompt.length + 3).trim()),
  )
  if (rest.length === q.decisions.length) {
    if (
      comment.body.includes(' → ') &&
      ticket.comments?.some((c) => c.replyTo === q.eventId && c.body.split(' → ')[0] === comment.body.split(' → ')[0])
    )
      throw new TeamBadInput('This question already has an answer.')
    const first = rest.shift()!
    const paired = first.prompt + ' → ' + comment.body
    if (paired.length <= 2000) comment.body = paired
  }
  comment.replyTo = q.eventId
  if (rest.length) ticket.question = { ...q, decisions: rest }
  else {
    delete ticket.question
    delete ticket.waitingAsk
    ticket.status = 'progress'
  }
}

function openQuestion(ticket: Ticket, comment: TicketComment, ask: TicketDecisions) {
  if (ticket.issue || ticket.source === 'external' || comment.authorKind === 'external' || ticket.status === 'done')
    throw new TeamBadInput('Choose an open, local ticket.')
  if ((ticket.comments?.length ?? 0) + ask.length > 100)
    throw new TeamBadInput('Leave enough room for replies on this ticket.')
  ticket.question = { eventId: comment.id, askedAt: comment.createdAt, decisions: ask }
  ticket.waitingAsk = comment.id
  ticket.status = 'needs_you'
}

export function guardQuestion(t: Ticket, status?: Ticket['status']) {
  if (status && status !== t.status && (t.question || status === 'needs_you'))
    throw new TeamBadInput('Answer the open question before changing the status.')
}
