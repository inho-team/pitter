import { LookupError } from '../shared/errors.js'
import { WorktreeLease } from '../storage/team-worktrees.js'
import { Delegation, type CliTask, type CliTaskState } from '@pitter/protocol'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'
import { type SavedTask } from '../storage/records.js'

const OVER = new Set<CliTaskState>(['blocked', 'done', 'not_done', 'dropped', 'halted', 'retried'])
/** States that are no longer watched and do not count toward the number handed out at once. */
export const isOver = (s: CliTaskState) => OVER.has(s)
/** States in which the agent that took the work may be working now. */
export const isRunning = (s: CliTaskState) => s === 'waiting' || s === 'starting' || s === 'working'

const taskLeases = new WeakMap<object, Map<string, WorktreeLease>>()
const OVER_MAX = 200

/** Records of handed-out work. Of finished work, only recent items are kept. */
export class TaskStore {
  private readonly tasks = new Map<string, SavedTask>()

  private readonly leases: Map<string, WorktreeLease>

  reserve(t: SavedTask) {
    if (!t.worktreeId) return true
    let lease = this.leases.get(t.id)
    if (!lease) {
      lease = new WorktreeLease(this.store, { hostId: t.hostId, worktreeId: t.worktreeId })
      this.leases.set(t.id, lease)
    }
    if (lease.held) lease.sessionId = t.sessionId
    return lease.held
  }
  reserveFollowup(t: SavedTask) {
    if (this.reserve(t)) return
    this.release(t.id)
    throw new LookupError(400, 'Another task is using this worktree. Try again later.')
  }
  release(id: string) {
    this.leases.get(id)?.release()
    this.leases.delete(id)
  }
  constructor(
    private readonly store: Pick<Store, 'tasks' | 'transaction' | 'getSetting' | 'setSetting'>,
    private readonly now: () => number = Date.now,
  ) {
    this.leases = taskLeases.get(store) ?? new Map()
    taskLeases.set(store, this.leases)
    for (const t of store.tasks.list()) this.tasks.set(t.id, t)
    for (const t of this.all()) if (t.state === 'working' || t.state === 'starting') this.reserve(t)
    const over = this.all().filter((t) => isOver(t.state))
    const needed = new Set(
      this.all()
        .filter((t) => t.state === 'waiting')
        .map((t) => t.after),
    )
    const expired = over
      .filter((t) => !needed.has(t.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(OVER_MAX)
    if (expired.length)
      this.store.transaction(() => {
        for (const t of expired) this.remove(t.id)
      })
  }

  /** The limits saved for each chat of a device. undefined when they cannot be read. */
  private limits(host: string): Record<string, unknown> | undefined {
    const saved = savedOr<unknown>(this.store, 'delegation:' + host, {}, undefined)
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : undefined
  }

  /** null is the default. undefined means limits were saved but cannot be read. */
  savedDelegation(owner: SavedTask['owner']): Delegation | null | undefined {
    if (!owner.chat || !owner.hostId || !owner.sessionId) return null
    const limits = this.limits(owner.hostId)
    if (limits && !Object.hasOwn(limits, owner.sessionId)) return null
    return Delegation.safeParse(limits?.[owner.sessionId]).data
  }

  /** The default can be looser than what the user chose, so unreadable limits hand out nothing. */
  delegation(owner: SavedTask['owner']) {
    const setting = this.savedDelegation(owner)
    if (setting === undefined)
      throw new LookupError(403, 'The task limits of this chat could not be read. Ask the user to set them again.')
    return setting
  }

  setDelegation(host: string, session: string, setting: Delegation | null) {
    const limits = this.limits(host)
    const settings = new Map(Object.entries(limits ?? {}))
    if (setting) settings.set(session, Delegation.parse(setting))
    else if (!settings.delete(session) && limits) return
    this.store.setSetting('delegation:' + host, Object.fromEntries(settings))
  }

  /** The chat is gone. Unreadable limits stay as they are, because clearing them would loosen the other chats. */
  forgetDelegation(host: string, session: string) {
    if (this.limits(host)) this.setDelegation(host, session, null)
  }

  open(owner: SavedTask['owner'], except?: string) {
    return this.all().filter((t) => {
      const root = t.delegationRoot ?? t.owner
      return !isOver(t.state) && t.id !== except && root.hostId === owner.hostId && root.sessionId === owner.sessionId
    })
  }

  all(): SavedTask[] {
    return [...this.tasks.values()]
  }

  get(id: string): SavedTask | undefined {
    return this.tasks.get(id)
  }

  // Dropping notifications does not stop a running agent. Keep its place until it goes idle.
  detached?: (lease: WorktreeLease, session: { hostId: string; worktreeId: string; sessionId: string }) => void
  save(t: SavedTask): void {
    this.store.tasks.save(t.id, t, t.createdAt)
    const before = this.tasks.get(t.id)
    this.tasks.set(t.id, t)
    const held = this.leases.get(t.id)
    if (held?.held) held.sessionId = t.sessionId
    if (this.detached && held?.held && before?.state === 'working' && t.state === 'dropped' && t.worktreeId) {
      this.leases.delete(t.id)
      this.detached(held, { hostId: t.hostId, worktreeId: t.worktreeId, sessionId: t.sessionId })
    }
    if (!isRunning(t.state)) this.release(t.id)
  }

  /** Writes over the current value. Does not undo other values that changed while waiting. */
  update(id: string, patch: Partial<SavedTask>): SavedTask {
    const t = this.tasks.get(id)
    if (!t) throw new Error(`No such task: ${id}`)
    const next = { ...t, ...patch, updatedAt: this.now() }
    if (patch.news && patch.news.requestId !== t.news?.requestId && patch.news.text !== t.news?.text)
      next.history = [...(t.history ?? []), { at: next.updatedAt, text: patch.news.text }].slice(-20)
    this.save(next)
    return next
  }

  remove(id: string): void {
    this.store.tasks.delete(id)
    this.tasks.delete(id)
    this.release(id)
  }
}

/** Publish transitions only after the underlying task and its workspace reservation are updated. */
export class TicketTaskStore extends TaskStore {
  onTicketState?: (task: SavedTask) => void

  override save(task: SavedTask) {
    const previous = this.get(task.id)?.state
    super.save(task)
    if (task.ticket && previous !== task.state) this.onTicketState?.(task)
  }
}

export const taskView = (
  t: SavedTask,
  host: string,
  now: CliTask['now'],
  /** How the chain of tries is going, from task-chain. Left out where it is not counted. */
  chain: Pick<CliTask, 'failures' | 'circuitBroken' | 'reopened'> = {},
): CliTask => ({
  ...chain,
  ...(t.delegationMax ? { delegationMax: t.delegationMax, depth: t.depth } : {}),
  ...(t.terminal ? { terminal: t.terminal.handle } : {}),
  ...(t.gate ? { gate: t.gate } : {}),
  ...(t.after ? { after: t.after } : {}),
  ...(t.group ? { group: t.group } : {}),
  ...(t.ticket ? { ticket: t.ticket } : {}),
  ...(t.parent ? { parent: t.parent } : {}),
  ...(t.history ? { history: t.history } : {}),
  ...(t.profileHash ? { profileHash: t.profileHash } : {}),
  id: t.id,
  title: t.title,
  agent: t.agent,
  state: t.state,
  now,
  hostId: t.hostId,
  host,
  worktreeId: t.worktreeId,
  made: t.fresh !== undefined,
  sessionId: t.sessionId,
  ...(t.effort ? { effort: t.effort } : {}),
  ...(t.chatClosed ? { chatClosed: true } : {}),
  ...(t.retryOf ? { retryOf: t.retryOf } : {}),
  ...(t.retriedBy ? { retriedBy: t.retriedBy } : {}),
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
  news: t.news && {
    state: t.news.state,
    answer: t.news.answer,
    cut: t.news.cut,
    held: t.news.how === 'held',
  },
})
