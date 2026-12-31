import { ticketPrompt, type Member, type Ticket, type Team } from '@pitter/protocol'
import type { AgentPort, WorkflowEngine, TicketEvent } from '../workflows/workflow-engine.js'
import type { TeamsService } from '../teams/teams.js'
import type { TicketsService } from '../teams/tickets.js'

import { TeamBadInput } from '../teams/teams.js'
import type { SessionLeases } from './session-leases.js'
type Options = {
  stopped(): boolean
  worktree(id: string, source: NonNullable<Team['defaultSpace']>): Promise<NonNullable<Team['defaultSpace']>>
  leases: SessionLeases
  running: (id: string) => boolean
  tickets: TicketsService
  teams: TeamsService
  runner: Pick<WorkflowEngine, 'onTicket' | 'matchesProgress'>
  delegate(ticket: Ticket, member: Member, ref: NonNullable<Team['defaultSpace']>): NonNullable<Ticket['thread']>
  port: AgentPort
  allowed(hostId: string, engine: Member['engine']): boolean
  log(line: string): void
}

function chosen(teams: Team[], t: Ticket) {
  if (t.teamId) return teams.find((team) => team.id === t.teamId)
  const candidates = teams.filter(
    (team) =>
      team.autoStartTickets &&
      (team.pickUp === 'assigned'
        ? t.assigneeId && team.memberIds.includes(t.assigneeId)
        : team.name.trim().toLowerCase() === t.tag.trim().toLowerCase()),
  )
  // Never guess between two workspaces.
  return candidates.length === 1 ? candidates[0] : undefined
}

export function ticketPickup(o: Options) {
  const { runner, tickets } = o
  // A queue entry has never been sent. Do not replay a launch with uncertain delivery.
  for (const t of tickets.snapshot().tickets)
    if (t.dispatch === 'waiting') tickets.dispatchState(t.id, { dispatch: 'failed' })
  tickets.start = (id, delegate) => {
    const t = tickets.find(id)
    if (!t || t.thread || t.session || busy(t) || o.running(id) || !t.assigneeId || t.status === 'done')
      throw new TeamBadInput('Check the ticket and assignee.')
    pickup(o, t, true, delegate)
  }
  return (ev: TicketEvent) => {
    const t = ev.ticket
    const runId = runner.onTicket(ev)
    // Matching procedures failed to start. Do not fall through to a direct agent.
    if (runId === null) return
    if (runId) {
      tickets.dispatchState(t.id, { runId })
      return
    }
    if (ev.by || ev.kind === 'status' || t.status !== 'todo' || t.source === 'external') return
    // Insert emits created and then assigned on the same stack.
    if (ev.kind === 'created' && t.assigneeId) return
    const current = tickets.find(t.id)
    if (!current || current.status !== 'todo' || current.thread || current.session || current.runId || busy(current))
      return
    pickup(o, current)
  }
}
function pickup(o: Options, current: Ticket, manual = false, delegate = false) {
  const { tickets, runner } = o
  const t = current
  const { teams, members } = o.teams.snapshot()
  const team = manual ? manualTeam(teams, t) : chosen(teams, current)
  if (!manual && !team?.autoStartTickets) return
  const ref = current.workspace ?? team?.defaultSpace
  if (!ref) return tickets.dispatchState(t.id, { dispatch: 'missingSpace' })
  const who = current.assigneeId ?? team?.leadId
  const member = members.find((m) => m.id === who && (team ? team.memberIds.includes(m.id) : manual && !t.teamId))
  if (!member) return tickets.dispatchState(t.id, { dispatch: 'missingMember' })
  if (!o.allowed(ref.hostId, member.engine)) return tickets.dispatchState(t.id, { dispatch: 'blocked' })
  if (t.status === 'todo' && runner.matchesProgress(current)) {
    tickets.patch(t.id, { status: 'progress' }, undefined, false, { kind: 'system' })
    return
  }
  if (delegate) {
    const thread = o.delegate(t, member, ref)
    tickets.dispatchState(t.id, { thread })
    if (t.status === 'todo') tickets.patch(t.id, { status: 'progress' }, undefined, false, { kind: 'system' })
    return
  }
  void send(o, current, member, ref, manual)
}

function manualTeam(teams: Team[], t: Ticket) {
  if (t.teamId) return teams.find((team) => team.id === t.teamId)
  const eligible = teams.filter((team) => team.memberIds.includes(t.assigneeId!) && team.defaultSpace)
  return eligible.length === 1 ? eligible[0] : undefined
}

const busy = (t: Ticket) => t.dispatch === 'starting' || t.dispatch === 'waiting'

function queuedTicket(o: Options, t: Ticket) {
  const latest = o.tickets.find(t.id)
  if (
    !latest ||
    latest.status !== t.status ||
    latest.assigneeId !== t.assigneeId ||
    latest.runId !== t.runId ||
    latest.session ||
    !busy(latest) ||
    o.running(t.id)
  )
    throw new Error('Ticket changed.')
  return latest
}
function recheck(o: Options, t: Ticket, member: Member, ref: NonNullable<Team['defaultSpace']>, manual: boolean) {
  const latest = queuedTicket(o, t)
  const { teams } = o.teams.snapshot()
  const team = manual ? manualTeam(teams, latest) : chosen(teams, latest)
  const target = latest.workspace ?? team?.defaultSpace
  const current = o.teams.member(member.id)
  if (
    (!manual && !team?.autoStartTickets) ||
    (latest.teamId && !team) ||
    (team && !team.memberIds.includes(member.id)) ||
    (latest.assigneeId ?? team?.leadId) !== member.id ||
    target?.hostId !== ref.hostId ||
    target.worktreeId !== ref.worktreeId ||
    !o.allowed(ref.hostId, current.engine)
  )
    throw new Error('Ticket assignment changed.')
  if (latest.dispatch === 'waiting') o.tickets.dispatchState(t.id, { dispatch: 'starting' })
  return { current, latest }
}
async function send(o: Options, t: Ticket, member: Member, ref: NonNullable<Team['defaultSpace']>, manual: boolean) {
  let lease
  try {
    // Block removal while reading the source. Plain folders keep their place in this queue.
    lease = o.leases.acquire(ref)
    o.tickets.dispatchState(t.id, { dispatch: 'waiting' })
    const place = await o.worktree(t.id, ref)
    if (o.stopped()) return lease.release()
    if (place.worktreeId !== ref.worktreeId) {
      lease.release()
      lease = o.leases.acquire(place)
    }
    if (!lease.held) await lease.ready
    if (o.stopped()) return lease.release()
    if (!lease.held) return failPickup(o, t, 'waiting')
    const { current: worker, latest } = recheck(o, t, member, ref, manual)
    const session = await o.port.dispatch(
      worker,
      place,
      ticketPrompt(latest),
      undefined,
      JSON.stringify(['ticket', latest.id, latest.runId]),
    )
    o.leases.track(lease, session)
    lease = undefined
    const current = o.tickets.find(t.id)
    if (!current) return
    o.tickets.dispatchState(t.id, { session })
    if (current.status === 'todo' && current.assigneeId === t.assigneeId)
      o.tickets.patch(t.id, { status: 'progress' }, undefined, false, { kind: 'system' })
  } catch {
    lease?.release()
    if (o.stopped()) return
    o.log('Ticket pickup failed for ' + t.id)
    failPickup(o, t)
  }
}

function failPickup(o: Options, t: Ticket, expected?: 'waiting') {
  const current = o.tickets.find(t.id)
  if (!current || current.session || current.runId !== t.runId) return
  if (expected ? current.dispatch === expected : busy(current)) o.tickets.dispatchState(t.id, { dispatch: 'failed' })
}
