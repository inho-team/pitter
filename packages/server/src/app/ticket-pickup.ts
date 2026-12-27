import { ticketPrompt, type Member, type Ticket, type Team } from '@pitter/protocol'
import type { AgentPort, WorkflowEngine, TicketEvent } from '../workflows/workflow-engine.js'
import type { TeamsService } from '../teams/teams.js'
import type { TicketsService } from '../teams/tickets.js'

type Options = {
  tickets: TicketsService
  teams: TeamsService
  runner: Pick<WorkflowEngine, 'onTicket' | 'matchesProgress'>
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
  return (ev: TicketEvent) => {
    const t = ev.ticket
    const runId = runner.onTicket(ev)
    if (runId) {
      tickets.dispatchState(t.id, { runId })
      return
    }
    if (ev.by || ev.kind === 'status' || t.status !== 'todo' || t.source === 'external') return
    // Insert emits created and then assigned on the same stack.
    if (ev.kind === 'created' && t.assigneeId) return
    const current = tickets.find(t.id)
    if (!current || current.status !== 'todo' || current.session || current.runId || current.dispatch === 'starting')
      return
    pickup(o, current)
  }
}
function pickup(o: Options, current: Ticket) {
  const { tickets, runner } = o
  const t = current
  const { teams, members } = o.teams.snapshot()
  const team = chosen(teams, current)
  if (!team?.autoStartTickets) return
  const ref = current.workspace ?? team.defaultSpace
  if (!ref) return tickets.dispatchState(t.id, { dispatch: 'missingSpace' })
  const who = current.assigneeId ?? team.leadId
  const member = members.find((m) => m.id === who && team.memberIds.includes(m.id))
  if (!member) return tickets.dispatchState(t.id, { dispatch: 'missingMember' })
  if (!o.allowed(ref.hostId, member.engine)) return tickets.dispatchState(t.id, { dispatch: 'blocked' })
  if (runner.matchesProgress(current)) {
    tickets.patch(t.id, { status: 'progress' })
    return
  }
  tickets.dispatchState(t.id, { dispatch: 'starting' })
  void send(o, current, member, ref)
}

async function send(o: Options, t: Ticket, member: Member, ref: NonNullable<Team['defaultSpace']>) {
  try {
    const session = await o.port.dispatch(member, ref, ticketPrompt(t))
    const current = o.tickets.find(t.id)
    if (!current) return
    o.tickets.dispatchState(t.id, { session })
    if (current.status === 'todo' && current.assigneeId === t.assigneeId) o.tickets.patch(t.id, { status: 'progress' })
  } catch {
    o.log('Ticket pickup failed for ' + t.id)
    o.tickets.dispatchState(t.id, { dispatch: 'failed' })
  }
}
