import type { Ticket } from '@pitter/protocol'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import { WorktreeLease } from '../storage/team-worktrees.js'
import type { Store } from '../storage/store.js'

type Session = NonNullable<Ticket['session']>
type Watcher = Pick<AgentStatusWatcher, 'ready' | 'find'> & {
  on(event: 'agents', listener: () => void): void
  off(event: 'agents', listener: () => void): void
}
type Owner = { session: Session; lease: WorktreeLease; seen: boolean; since: number }

export class SessionLeases {
  private owners = new Set<Owner>()
  private stop = new AbortController()
  private timer = setInterval(() => this.check(), 5000).unref()
  constructor(
    private store: Pick<Store, 'getSetting'>,
    private watcher: Watcher,
    tickets: Ticket[],
  ) {
    watcher.on('agents', this.check)
    for (const { session } of tickets)
      if (session) this.owners.add({ session, lease: this.acquire(session), seen: true, since: Date.now() })
    this.check()
  }
  acquire(ref: Pick<Session, 'hostId' | 'worktreeId'>) {
    return new WorktreeLease(this.store, ref, this.stop.signal)
  }
  track(lease: WorktreeLease, session: Session, recovered = false) {
    this.owners.add({ lease, session, seen: recovered, since: Date.now() })
    this.check()
  }
  private check = () => {
    for (const owner of this.owners) {
      const { hostId, sessionId } = owner.session
      const status = this.watcher.find(hostId, sessionId)?.status
      if (status === 'working' || status === 'attention') {
        owner.seen = true
        owner.since = Date.now()
        continue
      }
      // A missed first update or reconnect must not look like a completed turn.
      const elapsed = Date.now() - owner.since
      const idle = status === 'idle' && (owner.seen || elapsed >= 30000)
      const gone = !status && this.watcher.ready(hostId) && elapsed >= 30000
      if (idle || gone || elapsed >= 3600000) {
        owner.lease.release()
        this.owners.delete(owner)
      }
    }
  }
  close() {
    this.watcher.off('agents', this.check)
    clearInterval(this.timer)
    this.stop.abort()
    for (const owner of this.owners) owner.lease.release()
    this.owners.clear()
  }
}
