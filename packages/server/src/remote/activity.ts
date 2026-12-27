import {
  ACTIVITY_LIMIT,
  ACTIVITY_TTL,
  type ActivityEvent,
  type Alert,
  type ApprovalRequest,
  type WorkflowRun,
} from '@pitter/protocol'

type Target = Omit<ActivityEvent, 'kind' | 'at'>

/** Never spread a source object here. Even session references can include a question or approval revision. */
export class ActivityLog {
  private events: ActivityEvent[] = []
  private expiry?: NodeJS.Timeout
  constructor(
    private now: () => number,
    private changed: () => void,
  ) {}

  snapshot() {
    const cutoff = this.now() - ACTIVITY_TTL
    this.events = this.events.filter((e) => e.at > cutoff)
    return this.events
  }

  close() {
    clearTimeout(this.expiry)
    this.events = []
  }

  private schedule() {
    clearTimeout(this.expiry)
    const last = this.events.at(-1)
    if (!last) return
    // The retention window exceeds Node's maximum timer delay.
    this.expiry = setTimeout(
      () => {
        const size = this.events.length
        if (this.snapshot().length !== size) this.changed()
        this.schedule()
      },
      Math.min(2 ** 31 - 1, last.at + ACTIVITY_TTL - this.now()),
    ).unref()
  }

  record(kind: ActivityEvent['kind'], target: Target, at = this.now()) {
    const { hostId, sessionId, worktreeId, runId, space, terminalId, approvalId, assistant } = target
    const event: ActivityEvent = {
      kind,
      at,
      ...(hostId && { hostId }),
      ...(sessionId && { sessionId }),
      ...(worktreeId && { worktreeId }),
      ...(runId && { runId }),
      ...(space && { space }),
      ...(terminalId && { terminalId }),
      ...(approvalId && { approvalId }),
      ...(assistant && { assistant: true }),
    }
    const cutoff = this.now() - ACTIVITY_TTL
    this.events = [event, ...this.events]
      .filter((e) => e.at > cutoff)
      .sort((a, b) => b.at - a.at)
      .slice(0, ACTIVITY_LIMIT)
    this.schedule()
    this.changed()
  }

  alert(a: Alert, ref?: Alert['session'], workspace?: { hostId: string; worktreeId: string }) {
    const session = ref ?? a.chat
    this.record(a.kind, {
      ...session,
      ...a.terminal,
      ...workspace,
      ...(a.worktreeId && { worktreeId: a.worktreeId }),
      ...(a.space && { space: a.space }),
      ...(a.run && { runId: a.run }),
      ...(a.approvalId && { approvalId: a.approvalId }),
      ...(a.assistant && { assistant: true }),
    })
  }

  finished(r: WorkflowRun, previous?: string) {
    if (previous === r.status || r.status === 'running' || r.status === 'waiting') return
    // A failed step may have already announced this run.
    if (r.status === 'failed' && this.snapshot().some((e) => e.kind === 'failed' && e.runId === r.id)) return
    this.record(r.status, { runId: r.id }, r.endedAt)
  }

  decisions(requests: ApprovalRequest[]) {
    for (const r of requests) {
      if (r.state === 'approved' || r.state === 'denied')
        this.record(r.state, { ...r.session, approvalId: r.id, ...(r.run && { runId: r.run }) })
    }
  }
}
