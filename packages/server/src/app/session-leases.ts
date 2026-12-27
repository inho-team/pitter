import type { Ticket, WorkflowRun } from '@pitter/protocol'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import { WorktreeLease } from '../storage/team-worktrees.js'
import type { Store } from '../storage/store.js'

type Session = NonNullable<Ticket['session']>
type Watcher = Pick<AgentStatusWatcher, 'ready' | 'find' | 'reconcile'> & {
  on(event: 'agents', listener: () => void): void
  off(event: 'agents', listener: () => void): void
}
type Owner = { session: Session; lease: WorktreeLease; seen: boolean; since: number; missingSince?: number }

const key = 'worktree.sessionOwners'
function activeSessions(runs: WorkflowRun[]) {
  return runs.flatMap((run) => {
    if (run.kind === 'dag' || (run.status !== 'running' && run.status !== 'waiting')) return []
    return (run.sessions ?? []).filter((s) => run.steps[s.nodeId] === 'running' || run.steps[s.nodeId] === 'waiting')
  })
}

export class SessionLeases {
  private owners = new Set<Owner>()
  private stop = new AbortController()
  private timer = setInterval(() => this.check(), 5000).unref()
  constructor(
    private store: Pick<Store, 'getSetting' | 'setSetting'>,
    private watcher: Watcher,
    tickets: Ticket[],
    runs: WorkflowRun[] = [],
  ) {
    watcher.on('agents', this.check)
    // Recover live graph steps before engine recovery marks interrupted runs failed.
    // Older databases only recorded direct ticket owners.
    const saved = store.getSetting<Session[] | null>(key, null) ?? tickets.flatMap((t) => t.session ?? [])
    const unique = new Map<string, Session>()
    for (const { hostId, worktreeId, sessionId } of [...saved, ...activeSessions(runs)])
      unique.set(JSON.stringify([hostId, worktreeId, sessionId]), { hostId, worktreeId, sessionId })
    for (const session of unique.values())
      this.owners.add({ session, lease: this.acquire(session), seen: true, since: Date.now() })
    this.persist()
    this.check()
  }
  private persist() {
    this.store.setSetting(
      key,
      Array.from(this.owners, ({ session: { hostId, worktreeId, sessionId } }) => ({ hostId, worktreeId, sessionId })),
    )
  }
  acquire(ref: Pick<Session, 'hostId' | 'worktreeId'>) {
    return new WorktreeLease(this.store, ref, this.stop.signal)
  }
  track(lease: WorktreeLease, session: Session, recovered = false) {
    this.owners.add({ lease, session, seen: recovered, since: Date.now() })
    this.persist()
    this.check()
  }
  private check = () => {
    const before = this.owners.size
    const recheck = new Set<string>()
    for (const owner of this.owners) {
      const { hostId, sessionId } = owner.session
      const status = this.watcher.find(hostId, sessionId)?.status
      // Time offline does not count toward a confirmed absence.
      if (status || !this.watcher.ready(hostId)) delete owner.missingSince
      else if (owner.missingSince === undefined) {
        owner.missingSince = Date.now()
        recheck.add(hostId)
      }
      if (status === 'working' || status === 'attention') {
        owner.seen = true
        owner.since = Date.now()
        continue
      }
      // A missed first update or reconnect must not look like a completed turn.
      const elapsed = Date.now() - owner.since
      const idle = status === 'idle' && (owner.seen || elapsed >= 30000)
      const gone = owner.missingSince !== undefined && Date.now() - owner.missingSince >= 30000
      if (idle || gone || (owner.missingSince === undefined && elapsed >= 3600000)) {
        owner.lease.release()
        this.owners.delete(owner)
      }
    }
    if (before !== this.owners.size) this.persist()
    for (const host of recheck) void this.watcher.reconcile(host)
  }
  close() {
    this.watcher.off('agents', this.check)
    clearInterval(this.timer)
    this.stop.abort()
    for (const owner of this.owners) owner.lease.release()
    this.owners.clear()
  }
}
