import { requireLocalWork, type LocalWork } from '../agents/local-work.js'
import { randomUUID } from 'node:crypto'
import type { CliTask, CliTaskState } from '@pitter/protocol'
import { ChatHalt } from './chat-halt.js'
import { LookupError } from '../shared/errors.js'
import type { Halt, TaskWatchPort } from './task-halt.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { isOver, taskView, type TaskStore } from './task-store.js'
import { chainStatus } from './task-chain.js'
import { type SavedTask } from '../storage/records.js'
import { ANSWER_MAX, newsText, verdictOf } from './task-text.js'

const EVERY_MS = 5_000
/** Resting this long without a mark counts as stopped. */
const QUIET_MS = 30_000
const RESEND_MS = 30_000
/** The command splits its wait into several calls. For this long, news arriving between them is not sent to the chat. */
const GAP_MS = 5_000
/** Observations that are not saved. After a restart, counting begins again. */
type Seen = {
  now: CliTask['now']
  waitingForMark?: { requestId: string; at: number }
  resendAt: number
  /** Until this time the command may come back and ask again. */
  gapUntil: number
}

/** Decides how handed-out work turned out and tells the chat that handed it out, once each. */
export class TaskWatch implements TaskWatchPort {
  private readonly seen = new Map<string, Seen>()
  private readonly waiters = new Map<string, Set<() => void>>()
  /** Work being stopped. Keeps the stopped turn from being announced as a failure. */
  private readonly halting = new Set<string>()
  private readonly now: () => number
  private readonly chats: ChatHalt
  private timer: ReturnType<typeof setInterval> | undefined
  private running: Promise<void> | undefined
  private again = false
  private stopped = false

  constructor(
    private readonly opts: {
      tasks: TaskStore
      hosts: Pick<HostsService, 'summaries' | 'localProjects' | 'localSessions' | 'router'>
      watcher: {
        on(event: 'agents', cb: () => void): unknown
        off(event: 'agents', cb: () => void): unknown
      }
      now?: () => number
      sleep?: (ms: number) => Promise<void>
      log: (line: string) => void
    },
  ) {
    this.now = opts.now ?? Date.now
    this.chats = new ChatHalt(opts)
  }

  schedule?: () => Promise<void>
  start(): void {
    this.opts.watcher.on('agents', this.kick)
    this.timer = setInterval(this.kick, EVERY_MS)
    this.timer.unref?.()
  }

  stop(): void {
    this.stopped = true
    this.opts.watcher.off('agents', this.kick)
    clearInterval(this.timer)
    for (const wake of [...this.waiters.values()].flatMap((s) => [...s])) wake()
  }

  check(_id: string): void {
    this.kick()
  }

  view(t: SavedTask): CliTask {
    const host = this.opts.hosts.summaries().find((h) => h.id === t.hostId)
    const now = isOver(t.state) ? 'ok' : host?.state !== 'connected' ? 'unknown' : (this.seen.get(t.id)?.now ?? 'ok')
    return taskView(t, host?.name ?? t.hostId, now, chainStatus(this.opts.tasks, t))
  }

  /** Returns at once if there is something to tell; otherwise waits up to timeoutMs. A wait whose connection dropped counts as not having received the news. */
  async wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }> {
    const waiting = () => {
      const { state } = this.get(id)
      return state === 'waiting' || state === 'working' || state === 'starting'
    }
    if (waiting()) {
      let wake = () => {}
      const woken = new Promise<void>((resolve) => (wake = resolve))
      const all = this.waiters.get(id) ?? new Set()
      this.waiters.set(id, all.add(wake))
      const timer = setTimeout(wake, timeoutMs)
      signal?.addEventListener('abort', wake)
      if (signal?.aborted || this.stopped) wake()
      this.kick()
      await woken
      clearTimeout(timer)
      signal?.removeEventListener('abort', wake)
      all.delete(wake)
      if (!all.size) this.waiters.delete(id)
    }
    const t = this.get(id)
    if (waiting()) {
      if (!signal?.aborted) this.of(id).gapUntil = this.now() + GAP_MS
      return { task: this.view(t), timedOut: true }
    }
    const taken =
      t.news?.how === 'held' && !signal?.aborted ? this.opts.tasks.update(id, { news: { ...t.news, how: 'taken' } }) : t
    return { task: this.view(taken), timedOut: false }
  }

  /**
   * Stops the chat that took the work and stores it as halted. If it is already resting, sends no stop and settles that turn first.
   * A stopped chat appears as resting, drops out of the list, or keeps its state while only the turn ends (conformance test).
   */
  async halt(id: string, cancel: () => Promise<void>, timeoutMs: number): Promise<Halt> {
    const was = this.get(id)
    const first = await this.chats.look(was)
    if (first === 'unknown') throw new LookupError(502, 'Not stopped, because the device could not be asked.')
    let sent = false
    if (first !== 'missing' && first.status === 'idle') {
      // Do not overwrite the result of a turn that just finished with halted.
      await this.judge(id)
      if (this.get(id).state !== 'working') return { outcome: 'settled', queued: false }
    }
    this.halting.add(id)
    try {
      if (first !== 'missing' && first.status !== 'idle') {
        await cancel()
        sent = true
      }
      return await this.confirm(was, sent, timeoutMs)
    } finally {
      this.halting.delete(id)
    }
  }

  private async confirm(was: SavedTask, sent: boolean, timeoutMs: number): Promise<Halt> {
    const { id } = was
    const { requestId, sendId } = was.round
    const turn = await this.chats.untilRest(was, timeoutMs, was.round.sent ? (sendId ?? requestId) : undefined)
    if (!turn) return { outcome: 'unconfirmed', queued: false }
    const t = this.get(id)
    // If there was a follow-up or the result was decided while waiting, do not overwrite it.
    if (t.state !== 'working' || t.round.requestId !== requestId) return { outcome: 'settled', queued: false }
    const news = t.news?.how === 'held' ? { ...t.news, how: 'taken' as const } : t.news
    this.opts.tasks.update(id, { state: 'halted', news })
    this.seen.delete(id)
    for (const wake of this.waiters.get(id) ?? []) wake()
    return { outcome: sent ? 'halted' : 'idle', queued: turn === 'queued' }
  }

  /** Looks once over unfinished work and undelivered news. */
  async sweep(): Promise<void> {
    await Promise.all(
      this.opts.tasks
        .all()
        .filter((t) => t.state !== 'waiting' && t.state !== 'dropped' && !this.halting.has(t.id))
        .filter((t) => !isOver(t.state) || t.news?.how === 'held')
        .map(async (t) => {
          try {
            if (t.state !== 'starting' && !isOver(t.state)) await this.judge(t.id)
            await this.deliver(t.id)
          } catch (e) {
            this.note(t.id, e)
          }
        }),
    )
    if (!this.stopped) await this.schedule?.()
    for (const [id, set] of this.waiters)
      if (this.opts.tasks.get(id)?.state === 'blocked') for (const wake of set) wake()
  }

  /** Looks without overlapping. If called while running, runs once more after it finishes. */
  private readonly kick = (): void => {
    if (this.stopped) return
    if (this.running) {
      this.again = true
      return
    }
    this.running = this.sweep().finally(() => {
      this.running = undefined
      if (!this.again) return
      this.again = false
      this.kick()
    })
  }

  private get(id: string): SavedTask {
    const t = this.opts.tasks.get(id)
    if (!t) throw new LookupError(404, `No such task: ${id}`)
    return t
  }

  private of(id: string): Seen {
    const known = this.seen.get(id)
    if (known) return known
    const made: Seen = { now: 'ok', resendAt: 0, gapUntil: 0 }
    this.seen.set(id, made)
    return made
  }

  private async judge(id: string): Promise<void> {
    const { hostId, sessionId } = this.get(id)
    const look = await this.chats.look({ hostId, sessionId })
    const t = this.get(id)
    if (isOver(t.state)) return
    const s = this.of(id)
    if (look === 'unknown') {
      s.now = 'unknown'
      return
    }
    const local = requireLocalWork(this.opts.hosts, hostId)
    if ((await this.judgeLocal(local, t, s)) || look === 'missing' || look.status === 'idle') return
    if (look.status === 'attention' && s.now !== 'attention' && t.state === 'working' && t.news?.how !== 'held') {
      const text = '[pitter] Task ' + id + ' needs a person. Notify the user. Only the user can grant permission.'
      this.opts.tasks.update(id, {
        news: { requestId: randomUUID(), state: 'working', answer: text, text, cut: false, how: 'held' },
      })
    }
    s.now = look.status === 'attention' ? 'attention' : 'ok'
    if (t.state !== 'working' || t.told !== null) this.opts.tasks.update(id, { state: 'working', told: null })
  }

  private async judgeLocal(local: LocalWork, t: SavedTask, s: Seen): Promise<boolean> {
    // A newer chat turn cannot answer this task. Only a new task round resets its receipt.
    if (t.round.judged) return true
    const requestId = t.round.sendId ?? t.round.requestId
    const result = await local.waitForAgent({ requestId, timeoutMs: 0 })
    if (result.status === 'unproven' || result.sessionId !== t.sessionId) {
      s.now = 'unknown'
      return true
    }
    if (result.status === 'done') {
      const answer = result.answer ?? null
      s.now = 'ok'
      const state = result.outcome !== 'success' ? 'failed' : verdictOf(answer ?? '')
      if (state) {
        await this.settle(t, state, answer, requestId)
        return true
      }
      if (s.waitingForMark?.requestId !== requestId) s.waitingForMark = { at: this.now(), requestId }
      if (this.now() - s.waitingForMark.at >= QUIET_MS) await this.settle(t, 'stopped', answer, requestId)
      return true
    }
    return false
  }

  /** Saves the state and the news together. Dropped if there was a follow-up or it was abandoned meanwhile. */
  private async settle(
    was: SavedTask,
    state: CliTaskState,
    answer: string | null,
    told: string | null,
  ): Promise<boolean> {
    const t = this.get(was.id)
    if (isOver(t.state) || t.round.requestId !== was.round.requestId || this.halting.has(t.id)) return false
    const { text, cut } = newsText({
      id: t.id,
      title: t.title,
      state,
      host: this.view(t).host,
      worktreeId: t.worktreeId ?? '',
      sessionId: t.sessionId,
      answer,
    })
    this.opts.tasks.update(t.id, {
      state,
      told,
      round: { ...t.round, judged: true },
      news: { requestId: randomUUID(), state, text, answer: answer?.slice(0, ANSWER_MAX) ?? null, cut, how: 'held' },
    })
    Object.assign(this.of(t.id), { resendAt: 0 })
    for (const wake of this.waiters.get(t.id) ?? []) wake()
    return true
  }

  /** Sends undelivered news to the chat that handed out the work. A closed chat is not opened; it waits. */
  private async deliver(id: string): Promise<void> {
    const ready = () => {
      const t = this.opts.tasks.get(id)
      const s = this.of(id)
      if (t?.news?.how !== 'held' || t.state === 'dropped' || !t.owner.chat) return undefined
      if (this.waiters.has(id) || this.now() < s.gapUntil || this.now() < s.resendAt) return undefined
      return t
    }
    const { hostId, sessionId } = ready()?.owner ?? {}
    if (!hostId || !sessionId) return
    const look = await this.chats.look({ hostId, sessionId })
    const news = ready()?.news
    if (!news || look === 'missing' || look === 'unknown') return
    try {
      const args = { id: sessionId, text: news.text, requestId: news.requestId }
      await requireLocalWork(this.opts.hosts, hostId).sendToAgent(args)
    } catch (e) {
      this.of(id).resendAt = this.now() + RESEND_MS
      return this.note(id, e)
    }
    const t = this.opts.tasks.get(id)
    if (t?.news?.requestId === news.requestId) this.opts.tasks.update(id, { news: { ...t.news, how: 'sent' } })
  }

  /** Raw text that may contain the body or addresses is not kept. */
  private note(id: string, e: unknown): void {
    this.opts.log(
      `could not check handed-out work: ${id.slice(0, 11)}: ${e instanceof Error ? e.constructor.name : typeof e}`,
    )
  }
}
