import { modelFamily, reviewSources, type Member, type Team, type Workflow } from '@pitter/protocol'

export type ReviewWarning = { alternative: Member | undefined }

export function reviewWarnings(
  graph: Pick<Workflow, 'nodes' | 'edges' | 'scope' | 'ownerId'>,
  teams: Team[],
  members: Member[],
  assigneeId?: string | null,
) {
  const owners = teams.filter((t) =>
    graph.scope === 'team' ? t.id === graph.ownerId : t.memberIds.includes(graph.ownerId),
  )
  const lead = owners.find((t) => t.leadId)
  const byId = new Map(members.map((m) => [m.id, m]))
  function family(who: unknown) {
    if (typeof who !== 'string') return
    let id: string | null | undefined = who
    if (who === 'assignee') id = assigneeId
    else if (who === 'lead' || who.startsWith('team:')) {
      const team = who === 'lead' ? lead : teams.find((t) => t.id === who.slice(5))
      if (!team?.leadId || !team.memberIds.includes(team.leadId)) return
      id = team.leadId
    }
    const member = id && byId.get(id)
    return member ? modelFamily(member) : undefined
  }
  const warnings = new Map<string, ReviewWarning>()
  for (const node of graph.nodes) {
    if (node.kind !== 'agent.review' || node.config.chatOnly === true) continue
    const reviewer = family(node.config.who)
    if (!reviewer) continue
    const ids = node.config.reviewTargets
    const sources = reviewSources(graph, node.id, 'review')
    const writers = Array.isArray(ids) && ids.length ? sources.filter((s) => ids.includes(s.id)) : sources.slice(0, 1)
    const families = new Set(writers.map((s) => family(s.config.who)))
    if (!families.has(reviewer)) continue
    const alternative = members.find((m) => {
      const candidate = modelFamily(m)
      return candidate && !families.has(candidate) && owners.some((t) => t.memberIds.includes(m.id))
    })
    warnings.set(node.id, { alternative })
  }
  return warnings
}
