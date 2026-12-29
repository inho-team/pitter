import type { AgentTeamRun } from '@pitter/protocol'
import type { Store } from './store.js'

export const isolatedKey = (host: string, worktree: string) => 'agent-team.isolated.' + JSON.stringify([host, worktree])
export const activeKey = 'agent-team.active'
export const teamRunKey = (id: string) => 'agent-team.run.' + id

type Settings = Pick<Store, 'getSetting'>

// Team membership survives a restart, including runs still waiting for a confirmed stop.
export function teamWorktrees(store: Settings | undefined, host: string) {
  const held = new Set<string>()
  if (!store) return held
  for (const id of store.getSetting<string[]>(activeKey, [])) {
    const run = store.getSetting<AgentTeamRun | null>(teamRunKey(id), null)
    if (!run) throw new Error('Cannot verify team membership.')
    if (run.host === host) for (const member of run.members) held.add(member.worktree)
  }
  return held
}

// A local server owns one Store. Reserve before the first await so a new team cannot attach mid-removal.
const removing = new WeakMap<Settings, Set<string>>()
const key = (host: string, worktree: string) => JSON.stringify([host, worktree])

export function removalPending(store: Settings, host: string, worktree: string) {
  return removing.get(store)?.has(key(host, worktree)) === true
}

export function reserveRemoval(store: Settings, host: string, worktree: string) {
  const pending = removing.get(store) ?? new Set<string>()
  const id = key(host, worktree)
  if (leased(store, host, worktree) || pending.has(id) || teamWorktrees(store, host).has(worktree)) return
  removing.set(store, pending)
  pending.add(id)
  return () => pending.delete(id)
}

// Each queue belongs to one server. Rebuild it from live sessions, never from stale lock records.
const queues = new WeakMap<Settings, Map<string, Set<WorktreeLease>>>()
type Ref = { hostId: string; worktreeId: string }
export function leased(store: Settings | undefined, host: string, tree: string) {
  return !!store && !!queues.get(store)?.get(key(host, tree))?.size
}

export class WorktreeLease {
  private readonly queue: Set<WorktreeLease>
  private readonly forget: () => void
  private readonly wake = Promise.withResolvers<void>()
  readonly ready = this.wake.promise

  constructor(store: Settings, ref: Ref, signal?: AbortSignal) {
    const { hostId, worktreeId } = ref
    signal?.throwIfAborted()
    if (removalPending(store, hostId, worktreeId)) throw new Error('Worktree removal in progress.')
    const map = queues.get(store) ?? new Map<string, Set<WorktreeLease>>()
    queues.set(store, map)
    const id = key(hostId, worktreeId)
    this.queue = map.get(id) ?? new Set()
    map.set(id, this.queue)
    this.queue.add(this)
    this.forget = () => {
      signal?.removeEventListener('abort', this.release)
      if (!this.queue.size) map.delete(id)
    }
    signal?.addEventListener('abort', this.release, { once: true })
    if (this.held) this.wake.resolve()
  }
  /** A follow-up may reach the current owner, never a different session in the same tree. */
  sessionId?: string
  private released = false
  private borrowers = 0
  static borrow(store: Settings, ref: Ref, sessionId: string) {
    const owner = queues.get(store)?.get(key(ref.hostId, ref.worktreeId))?.values().next().value
    if (!owner || owner.sessionId !== sessionId) return
    owner.borrowers++
    let active = true
    return {
      ready: owner.ready,
      get held() {
        return active
      },
      release: () => {
        if (!active) return
        active = false
        owner.borrowers--
        if (owner.released) owner.release()
      },
    }
  }
  get held() {
    return !this.released && this.queue.values().next().value === this
  }
  release = () => {
    this.released = true
    if (this.borrowers) return
    if (!this.queue.delete(this)) return
    this.forget()
    this.wake.resolve()
    const next = this.queue.values().next().value
    next?.wake.resolve()
  }
}
