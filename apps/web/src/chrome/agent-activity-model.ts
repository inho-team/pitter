import type { ActivityEvent, AgentSummary, WorkflowRun } from '@pitter/protocol'

export type ActivityKind = 'started' | 'waiting' | 'finished' | 'failed'
type Session = Pick<AgentSummary, 'hostId' | 'sessionId'>
export type ActivityItem = {
  id: string
  agent: string
  kind: ActivityKind
  title: string
  detail?: string
  time: number
  target?: Session | { run: string } | { hostId: string; terminalId: string }
  progress?: number
}
export const sessionKey = (s: Session) => JSON.stringify([s.hostId, s.sessionId])

function completions(events: ActivityEvent[], since: number) {
  const times = new Map<string, number>()
  for (const { kind, at, hostId, sessionId } of events) {
    if (at < since || !hostId || !sessionId || (kind !== 'done' && kind !== 'workDone')) continue
    const id = sessionKey({ hostId, sessionId })
    times.set(id, Math.max(times.get(id) ?? 0, at))
  }
  return times
}

function agentKind(status: AgentSummary['status'], end?: number) {
  if (status === 'working') return 'started'
  if (status === 'attention') return 'waiting'
  if (status === 'idle' && end !== undefined) return 'finished'
}
function runKind(status: WorkflowRun['status']) {
  if (status === 'running') return 'started'
  if (status === 'waiting') return 'waiting'
  if (status === 'failed') return 'failed'
  return 'finished'
}
function workflowItem(run: WorkflowRun, agent: string | undefined, since: number): ActivityItem | undefined {
  if (!agent || run.queued) return
  const kind = runKind(run.status)
  const time = run.endedAt ?? run.startedAt
  if ((kind === 'finished' || kind === 'failed') && time < since) return
  return {
    id: 'run:' + run.id,
    agent,
    title: run.need?.prompt ?? '#' + run.number,
    kind,
    time,
    target: { run: run.id },
  }
}

export function agentActivityItems(
  agents: AgentSummary[],
  runs: WorkflowRun[],
  events: ActivityEvent[],
  since: number,
  names: Map<string, string>,
) {
  const items = new Map<string, ActivityItem>()
  const ends = completions(events, since)
  for (const a of agents) {
    if (a.hidden || a.status === 'unknown') continue
    const id = sessionKey(a)
    const end = ends.get(id) ?? (a.done && a.updatedAt >= since ? a.updatedAt : undefined)
    const kind = agentKind(a.status, end)
    if (!kind) continue
    const target = a.terminalId
      ? { hostId: a.hostId, terminalId: a.terminalId }
      : { hostId: a.hostId, sessionId: a.sessionId }
    items.set(id, {
      id,
      agent: a.agent,
      title: a.title,
      kind,
      time: kind === 'finished' && end !== undefined ? end : a.updatedAt,
      target,
      ...(a.progress !== undefined && { progress: a.progress / 100 }),
    })
  }
  for (const run of runs) {
    const item = workflowItem(run, names.get(run.workflowId), since)
    if (item) items.set(item.id, item)
  }
  return [...items.values()].sort((a, b) => a.time - b.time)
}
