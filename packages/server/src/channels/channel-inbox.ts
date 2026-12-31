import { pendingDeliveries, acknowledge, ticketTeam, type Delivery } from '../teams/ticket-delivery.js'
import {
  ChannelError,
  ENGINES,
  memberOf,
  type ChannelSession,
  sameResource,
  type ChannelRef,
  type ChannelSnapshot,
  type ChannelMessage,
  type ChannelRun,
} from '@pitter/protocol'
import { active, type Options } from './channel-context.js'

export class ChannelInbox {
  private scheduled = false
  private closed = false
  private readonly unfinished = new Set<string>()
  constructor(
    private o: Options,
    private data: ChannelSnapshot,
    private persist: (data: ChannelSnapshot) => void,
    private pump: () => void,
  ) {
    for (const r of data.runs) if (active(r)) this.unfinished.add(r.id)
    this.o.tickets?.on('tickets', this.scheduleInbox)
    this.scheduleInbox()
  }
  close() {
    this.closed = true
    clearTimeout(this.retry)
    this.o.tickets?.off('tickets', this.scheduleInbox)
  }
  private retry?: ReturnType<typeof setTimeout>
  scheduleInbox = () => {
    if (!this.o.tickets || this.closed) return
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      this.drainInbox()
    })
  }
  private drainInbox() {
    if (this.closed) return
    clearTimeout(this.retry)
    try {
      for (const d of pendingDeliveries(this.o.store)) {
        if (!this.data.runs.some((r) => r.messageId === d.id) && this.currentDelivery(d.ticketId, d.memberId, d, d.ref))
          this.acceptDelivery(d)
        acknowledge(this.o.store, d.id)
      }
      this.pump()
    } catch {
      this.o.log?.('Could not queue a ticket update. Retrying.')
      this.retry = setTimeout(() => this.drainInbox(), 5000).unref()
      return
    }
    if (!this.closed && this.data.runs.some((r) => r.delivery && r.state === 'queued'))
      this.retry = setTimeout(() => this.drainInbox(), 2000).unref()
  }
  bound(r: ChannelRun): ChannelSession | undefined {
    if (!r.delivery || !r.ticketId) return
    const ticket = this.o.tickets?.find(r.ticketId)
    const at = ticket?.session
    if (!at || at.hostId !== r.ref?.hostId || memberOf(this.o.members(), at)?.id !== r.memberId) return
    const agent = this.o.hosts.localSessions
      ?.list(at.hostId)
      .find((x) => x.sessionId === at.sessionId && x.worktreeId === at.worktreeId)
    const msg = this.data.messages.find((x) => x.id === r.messageId)
    const engine = ENGINES.find((id) => id === agent?.agent)
    if (!engine || !msg) return
    return { ...at, agent: engine, memberId: r.memberId, roomId: msg.roomId, threadId: msg.threadId }
  }
  ready(r: ChannelRun, pending: Set<string>, save: () => void) {
    if (!r.delivery) return true
    if (!this.currentDelivery(r.ticketId!, r.memberId, r.delivery, r.ref)) {
      r.state = 'failed'
      r.reason = 'The ticket or team changed. Check the assignment.'
      save()
      return false
    }
    if (pending.has(r.memberId)) return false
    pending.add(r.memberId)
    const ticket = this.o.tickets?.find(r.ticketId!)
    if (ticket?.dispatch === 'waiting' || ticket?.dispatch === 'starting') return false
    return (
      (r.delivery.retryAt ?? 0) <= Date.now() && !this.data.runs.some((b) => b.memberId === r.memberId && active(b))
    )
  }
  retryLater(run: ChannelRun) {
    if (!run.delivery) return false
    const attempt = (run.delivery.attempts ?? 0) + 1
    run.delivery.attempts = attempt
    if (attempt >= 3 && run.ref && this.o.hosts.localProjects(run.ref.hostId)) return false
    run.delivery.retryAt = Date.now() + Math.min(60000, 1000 * 2 ** Math.min(attempt, 6))
    run.state = 'queued'
    this.scheduleInbox()
    return true
  }
  recheck(run: ChannelRun) {
    if (run.delivery && !this.currentDelivery(run.ticketId!, run.memberId, run.delivery, run.ref))
      throw new ChannelError('Check the ticket assignment.')
  }
  completed(run: ChannelRun) {
    if (run.delivery) run.delivery.completedAt = Date.now()
    run.state = 'done'
  }
  received(run: ChannelRun, save: () => void) {
    if (!run.delivery) return
    run.delivery.receivedAt = Date.now()
    save()
  }
  private currentDelivery(id: string, memberId: string, d: Pick<Delivery, 'teamId' | 'kind'>, ref: ChannelRef | null) {
    const t = this.o.tickets?.find(id)
    if (!t || t.source === 'external' || t.issue || !ref) return false
    const team = ticketTeam(this.o.teams(), t)
    const place = t.workspace ?? team?.defaultSpace
    return (
      team?.id === d.teamId &&
      team.autoStartTickets &&
      team.memberIds.includes(memberId) &&
      place &&
      sameResource(place, ref) &&
      (t.status !== 'done' || d.kind === 'result' || d.kind === 'notice') &&
      (d.kind !== 'assignment' || t.assigneeId === memberId) &&
      (d.kind !== 'notice' || t.assigneeId !== memberId)
    )
  }
  private acceptDelivery(d: Delivery) {
    const roomId = 'dm:' + d.memberId
    const t = this.o.tickets!.find(d.ticketId)!
    const prior = this.data.runs.findLast((r) => r.ticketId === t.id && r.memberId === d.memberId)
    const threadId =
      (t.thread?.roomId === roomId ? t.thread.threadId : undefined) ??
      this.data.messages.find((m) => m.id === prior?.messageId)?.threadId ??
      d.id
    const msg: ChannelMessage = {
      id: d.id,
      roomId,
      threadId,
      author: d.author.authorId ?? 'ticket',
      name: d.author.authorName ?? 'Pitter',
      at: Date.now(),
      text: d.text,
      targets: [d.memberId],
    }
    const run: ChannelRun = {
      id: d.id,
      messageId: d.id,
      origin: d.id,
      memberId: d.memberId,
      ref: d.ref,
      state: 'queued',
      direct: true,
      ticketId: t.id,
      delivery: { kind: d.kind, teamId: d.teamId },
    }
    const next = {
      ...this.data,
      revision: this.data.revision + 1,
      messages: [...this.data.messages, msg],
      runs: [...this.data.runs, run],
    }
    this.persist(next)
    Object.assign(this.data, next)
  }

  notify(data: ChannelSnapshot) {
    if (!this.o.onReply) return
    for (const run of data.runs) {
      if (active(run) || run.state === 'queued') {
        this.unfinished.add(run.id)
        continue
      }
      if (!this.unfinished.delete(run.id) || run.state !== 'done' || run.ticketId) continue
      const reply = data.messages.findLast((m) => m.runId === run.id)
      if (!reply) continue
      const source = data.messages.find((m) => m.id === run.messageId)
      if (!source) continue
      // Follow-up bot handoffs are private. Only a final channel answer may address the person.
      if (
        source.author !== null &&
        (reply.roomId.startsWith('dm:') ||
          reply.targets.length ||
          !(this.o.channelMessages?.() || /(?:^|\s)@(?:me|user|사용자)(?=$|[\s,.!?])/iu.test(reply.text)))
      )
        continue
      const session = data.sessions.find((s) => s.sessionId === reply.sessionId)
      this.o.onReply(reply, session ? { hostId: session.hostId, sessionId: session.sessionId } : undefined)
    }
  }
}
