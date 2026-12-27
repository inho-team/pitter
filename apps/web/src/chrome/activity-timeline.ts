import { ACTIVITY_LIMIT, ACTIVITY_TTL, type ActivityEvent, type AgentSummary, type WorkflowRun } from '@pitter/protocol'

/** Older servers and freshly restarted servers can still supply completed runs and resting terminals. */
export function timeline(events: ActivityEvent[], runs: WorkflowRun[], sessions: AgentSummary[], now: number) {
  const rows = events.filter(
    (e) =>
      e.at > now - ACTIVITY_TTL &&
      !sessions.some((s) => s.hidden && s.hostId === e.hostId && s.sessionId === e.sessionId),
  )
  for (const { id, status, endedAt } of runs) {
    if (!endedAt || endedAt <= now - ACTIVITY_TTL || status === 'running' || status === 'waiting') continue
    if (!rows.some((e) => e.runId === id && e.kind === status)) rows.push({ kind: status, at: endedAt, runId: id })
  }
  for (const { hostId, sessionId, done, hidden, updatedAt } of sessions) {
    if (hidden || !done || updatedAt <= now - ACTIVITY_TTL) continue
    if (!rows.some((e) => e.hostId === hostId && e.sessionId === sessionId && e.kind === 'workDone'))
      rows.push({ kind: 'workDone', hostId, sessionId, at: updatedAt })
  }
  return rows.sort((a, b) => b.at - a.at).slice(0, ACTIVITY_LIMIT)
}
