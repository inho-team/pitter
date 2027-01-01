import { randomUUID } from 'node:crypto'
import { validAnswers } from './local-questions.js'
import { QuestionGone } from '@pitter/core-runtime/errors'
import type { AgentAnswer, AgentQuestion, AgentItem, ClientMessage, UsageWindow } from '@pitter/protocol'
import type { Session } from './local-session-history.js'

const changed = 'This request has already ended or changed.'
export type TurnCheckpoint = <T>(
  turn: { hostId: string; worktreeId: string; sessionId: string; turnId: string },
  text: string,
  dispatch: (prompt: string) => Promise<T>,
) => Promise<T>

/** How long growing text may wait so that later pieces join it in one update. */
export const textWindow = 80

type Approval = { item: AgentItem; resolve: (id: string) => void; reject: (error: Error) => void }

function replyPreview(text: string) {
  const lines: string[] = []
  for (const line of text.slice(0, 512).split(/\r?\n/)) {
    if (line.startsWith('```pitter-visual')) break
    if (!line.startsWith('::pitter-visual')) lines.push(line)
  }
  return lines.join('\n').trim()
}

export class ActiveTurn {
  quota?: UsageWindow[]
  readonly controller = new AbortController()
  readonly forceController = new AbortController()
  private stopRequest?: { id: string; at: number; timer: NodeJS.Timeout }
  get stopping() {
    const request = this.stopRequest
    if (!request) return
    const elapsed = Math.max(0, Date.now() - request.at)
    return { id: request.id, elapsed, force: elapsed >= 10_000 }
  }
  interrupt(publish: () => void) {
    // Nothing can be published after the abort, so keep the text received so far.
    this.tryFlush()
    this.stopRequest = { id: randomUUID(), at: Date.now(), timer: setTimeout(publish, 10_000).unref() }
    this.controller.abort()
    this.rejectPending()
    publish()
  }
  force(stopId: string) {
    if (!this.stopping?.force || this.stopping.id !== stopId)
      throw new Error('Stop is no longer eligible for force stop.')
    this.forceController.abort()
  }
  cleanup() {
    clearTimeout(this.stopRequest?.timer)
    this.tryFlush()
    clearTimeout(this.window)
    this.release()
  }
  readonly items = new Map<string, AgentItem>()
  readonly approvals = new Map<string, Approval>()
  private readonly questions = new Map<string, ReturnType<typeof Promise.withResolvers<AgentAnswer[]>>>()
  get pending() {
    return !!(this.questions.size || this.approvals.size)
  }
  question(s: Session, key: string, questions: AgentQuestion[]) {
    const id = s.userId + ':question:' + key
    if (!key || !questions.length || questions.length > 4 || this.items.has(id)) throw new Error(changed)
    s = this.flush()
    const pending = Promise.withResolvers<AgentAnswer[]>()
    this.questions.set(id, pending)
    this.update({ ...s, summary: { ...s.summary, status: 'attention' } }, [
      { kind: 'question', id, turnId: s.turnId, revision: 1, ask: { state: 'pending', questions } },
    ])
    return pending.promise
  }
  answer(s: Session, m: Extract<ClientMessage, { type: 'agent.answer' }>) {
    const item = this.items.get(m.itemId)
    const pending = this.questions.get(m.itemId)
    if (
      !pending ||
      this.controller.signal.aborted ||
      item?.ask?.state !== 'pending' ||
      item.revision !== m.revision ||
      !validAnswers(item.ask.questions, m.answers)
    )
      throw new QuestionGone()
    this.questions.delete(m.itemId)
    try {
      this.update({ ...s, summary: { ...s.summary, status: this.pending ? 'attention' : 'working' } }, [
        { ...item, revision: item.revision + 1, ask: { ...item.ask, state: 'resolved', answers: m.answers } },
      ])
      pending.resolve(m.answers)
    } catch (error) {
      pending.reject(new Error(changed))
      throw error
    }
  }
  constructor(
    private readonly release: () => void,
    private readonly update: (s: Session, items: AgentItem[]) => void,
    private readonly current: () => Session,
  ) {}

  private held?: AgentItem
  private window?: NodeJS.Timeout

  /** Publishes the waiting text and returns the session as it is afterwards. */
  flush() {
    if (this.held) {
      this.publish(this.current(), this.held)
      this.held = undefined
    }
    return this.current()
  }

  // A failed save keeps the text waiting. The next window, item or end of the turn tries again.
  private tryFlush() {
    try {
      this.flush()
    } catch {
      this.openWindow()
    }
  }

  private openWindow() {
    clearTimeout(this.window)
    this.window = setTimeout(() => {
      this.window = undefined
      this.tryFlush()
    }, textWindow).unref()
  }

  private publish(s: Session, item: AgentItem) {
    const text = item.kind === 'assistant' || item.kind === 'reasoning'
    const summary =
      item.kind === 'assistant' && item.text ? { ...s.summary, lastMessage: replyPreview(item.text) } : s.summary
    const sequence = this.items.get(item.id)?.sequence
    this.update({ ...s, summary }, [{ ...item, sequence, turnId: s.turnId }])
    if (text) this.openWindow()
  }

  connected(s: Session, providerId: string, sessions: ReadonlyMap<string, Session>) {
    if (!providerId.trim() || (s.providerId && s.providerId !== providerId)) throw new Error(changed)
    if (s.phase !== 'opening') return
    if (!s.providerId) {
      for (const other of sessions.values())
        if (
          other.summary.hostId === s.summary.hostId &&
          other.summary.agent === s.summary.agent &&
          other.providerId === providerId
        )
          throw new Error(changed)
    }
    this.update({ ...s, providerId, phase: 'sending' }, [])
  }
  started(s: Session, turnId: string) {
    if (s.phase === 'running' && s.turnId === turnId) return
    if (s.phase !== 'sending' || !turnId.trim()) throw new Error(changed)
    const user = this.items.get(s.userId)!
    this.update({ ...s, turnId, phase: 'running' }, [{ ...user, turnId, revision: user.revision + 1 }])
  }

  item(s: Session, item: AgentItem) {
    if (item.kind === 'user' || item.kind === 'turn' || item.kind === 'approval' || item.approval || item.ask)
      throw new Error(changed)
    const id = s.userId + ':' + item.id
    const waiting = this.held?.id === id
    const old = waiting ? this.held : this.items.get(id)
    if (old && old.revision >= item.revision) return
    if (old && old.kind !== item.kind) throw new Error(changed)
    // Each revision holds the whole text, so the newest one replaces the one that waits.
    if (!waiting) s = this.flush()
    const next = { ...item, id }
    if (old && this.window && (item.kind === 'assistant' || item.kind === 'reasoning')) this.held = next
    else this.publish(s, next)
  }

  ask(s: Session, input: AgentItem) {
    const id = s.userId + ':' + input.id
    if (input.kind !== 'approval' || input.approval?.state !== 'pending' || this.items.has(id)) throw new Error(changed)
    const options = input.approval.options.filter((o) => o.intent === 'allow_once' || o.intent === 'reject_once')
    if (!options.some((o) => o.intent === 'reject_once') || new Set(options.map((o) => o.id)).size !== options.length)
      throw new Error(changed)
    s = this.flush()
    const item = { ...input, approval: { ...input.approval, options }, id, sequence: undefined, turnId: s.turnId }
    return new Promise<string>((resolve, reject) => {
      this.approvals.set(id, { item, resolve, reject })
      this.update({ ...s, summary: { ...s.summary, status: 'attention' } }, [item])
    })
  }

  approve(s: Session, m: Extract<ClientMessage, { type: 'agent.approve' }>) {
    const pending = this.approvals.get(m.itemId)
    const item = this.items.get(m.itemId)
    const option = pending?.item.approval?.options.find((o) => o.id === m.optionId)
    if (this.controller.signal.aborted || !pending || !item?.approval || item.revision !== m.revision || !option)
      throw new Error(changed)
    this.approvals.delete(m.itemId)
    try {
      const resolved: AgentItem = {
        ...item,
        revision: item.revision + 1,
        approval: { ...item.approval, state: 'resolved', selected: m.optionId },
      }
      this.update({ ...s, summary: { ...s.summary, status: this.pending ? 'attention' : 'working' } }, [resolved])
      pending.resolve(m.optionId)
    } catch (error) {
      pending.reject(new Error(changed))
      throw error
    }
  }

  rejectPending() {
    for (const pending of this.approvals.values()) pending.reject(new Error(changed))
    this.approvals.clear()
    for (const pending of this.questions.values()) pending.reject(new Error(changed))
    this.questions.clear()
  }
}
