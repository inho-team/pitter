import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import type { Ticket, WorkflowRun } from '@pitter/protocol'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import { WorktreeLease } from '../storage/team-worktrees.js'
import type { Store } from '../storage/store.js'

type Session = NonNullable<Ticket['session']> & { terminal?: true }
type Ref = Pick<Session, 'hostId' | 'worktreeId'>
type Watcher = Partial<Pick<AgentStatusWatcher, 'terminalStatus' | 'synchronousChatStatus'>> &
  Pick<AgentStatusWatcher, 'ready' | 'find' | 'reconcile'> & {
    on(event: 'agents', listener: () => void): void
    off(event: 'agents', listener: () => void): void
  }
type Reservation = Pick<WorktreeLease, 'ready' | 'held' | 'release'>
type Owner = {
  session: Session
  lease: Reservation
  seen: boolean
  since: number
  missingSince?: number
  sending?: number
}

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
    const restored: Session[] = [...saved, ...activeSessions(runs)]
    for (const { hostId, worktreeId, sessionId, terminal } of restored)
      unique.set(JSON.stringify([hostId, worktreeId, sessionId, terminal]), {
        hostId,
        worktreeId,
        sessionId,
        ...(terminal && { terminal }),
      })
    for (const session of unique.values())
      this.owners.add({ session, lease: this.acquire(session), seen: true, since: Date.now() })
    this.persist()
    this.check()
  }
  private persist() {
    this.store.setSetting(
      key,
      Array.from(this.owners, ({ session: { hostId, worktreeId, sessionId, terminal } }) => ({
        hostId,
        worktreeId,
        sessionId,
        ...(terminal && { terminal }),
      })),
    )
  }
  acquire(ref: Pick<Session, 'hostId' | 'worktreeId'>) {
    return new WorktreeLease(this.store, ref, this.stop.signal)
  }
  track(lease: Reservation, session: Session, recovered = false) {
    this.owners.add({ lease, session, seen: recovered, since: Date.now() })
    this.persist()
    this.check()
  }
  /** Wait only while the requesting screen can still accept the launch. Once dispatched, the
   * session owns the reservation independently of the socket, including across reconnects. */
  async dispatch(
    ref: Ref,
    current: () => boolean,
    run: () => Promise<Pick<Session, 'sessionId' | 'terminal'> | void>,
    lease: Reservation = this.acquire(ref),
  ) {
    let transferred = false
    try {
      if (!lease.held) {
        const timeout = setTimeout(lease.release, 30000)
        try {
          await lease.ready
        } finally {
          clearTimeout(timeout)
        }
      }
      if (!lease.held || !current()) throw new Error('The request expired. Please try again.')
      const owner = await run()
      if (owner && lease.held && !this.stop.signal.aborted) {
        transferred = true
        this.track(lease, { hostId: ref.hostId, worktreeId: ref.worktreeId, ...owner })
      }
    } finally {
      if (!transferred) lease.release()
    }
  }

  async follow(hostId: string, sessionId: string, current: () => boolean, send: () => Promise<void>) {
    const existing = [...this.owners].find(
      ({ session, lease }) =>
        lease.held && !session.terminal && session.hostId === hostId && session.sessionId === sessionId,
    )
    const observed = this.watcher.find(hostId, sessionId)
    if (!current() || (existing && observed && observed.worktreeId !== existing.session.worktreeId))
      throw new Error('The conversation changed. Open it again.')
    if (existing) return this.continueTurn(existing, send)
    if (!this.watcher.find(hostId, sessionId)) await this.watcher.reconcile(hostId)
    const at = this.watcher.find(hostId, sessionId)
    if (!at?.worktreeId || !current()) throw new Error('The conversation changed. Open it again.')
    return this.sendTo(at, { sessionId }, current, async () => {
      if (this.watcher.find(hostId, sessionId)?.worktreeId !== at.worktreeId)
        throw new Error('The conversation changed. Open it again.')
      await send()
    })
  }

  async terminal(ref: Ref, handle: string, current: () => boolean, send: () => Promise<void>) {
    const existing = [...this.owners].find(
      ({ session, lease }) =>
        lease.held &&
        session.terminal &&
        session.hostId === ref.hostId &&
        session.worktreeId === ref.worktreeId &&
        session.sessionId === handle,
    )
    if (!current()) throw new Error('The request expired. Please try again.')
    if (existing) return this.continueTurn(existing, send)
    return this.sendTo(ref, { sessionId: handle, terminal: true }, current, send)
  }

  private async sendTo(
    ref: Ref,
    target: Pick<Session, 'sessionId' | 'terminal'>,
    current: () => boolean,
    send: () => Promise<void>,
  ) {
    // A managed task may finish while its follow-up is uploading. Keep its place
    // in the queue until both the managed task and the new turn have finished.
    const borrowed = target.terminal ? undefined : WorktreeLease.borrow(this.store, ref, target.sessionId)
    let uncertain: SendOutcomeUnknown | undefined
    await this.dispatch(
      ref,
      current,
      async () => {
        try {
          await send()
        } catch (error) {
          if (!(error instanceof SendOutcomeUnknown)) throw error
          // The device may be working even though the acknowledgement was lost.
          uncertain = error
        }
        return target
      },
      borrowed,
    )
    if (uncertain) throw uncertain
  }

  // The previous turn can become idle while a follow-up is still uploading.
  private async continueTurn(owner: Owner, send: () => Promise<void>) {
    owner.sending = (owner.sending ?? 0) + 1
    try {
      await send().catch((error) => {
        if (error instanceof SendOutcomeUnknown) this.reset(owner)
        throw error
      })
      this.reset(owner)
    } finally {
      owner.sending--
      this.check()
    }
  }

  private reset(owner: Owner) {
    owner.seen = false
    owner.since = Date.now()
    delete owner.missingSince
  }

  private status({ hostId, sessionId, terminal }: Session) {
    return terminal ? this.watcher.terminalStatus?.(hostId, sessionId) : this.watcher.find(hostId, sessionId)?.status
  }

  private check = () => {
    const before = this.owners.size
    const recheck = new Set<string>()
    for (const owner of this.owners) {
      if (owner.sending) continue
      const { hostId } = owner.session
      const status = this.status(owner.session)
      // Time offline does not count toward a confirmed absence.
      if (status || !this.watcher.ready(hostId)) delete owner.missingSince
      else if (owner.missingSince === undefined) {
        owner.missingSince = Date.now()
        if (!owner.session.terminal) recheck.add(hostId)
      }
      if (status === 'working' || status === 'attention') {
        owner.seen = true
        owner.since = Date.now()
        continue
      }
      // A missed first update or reconnect must not look like a completed turn.
      const elapsed = Date.now() - owner.since
      const local = !owner.session.terminal && this.watcher.synchronousChatStatus
      const idle = status === 'idle' && (local || owner.seen || elapsed >= 30000)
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
