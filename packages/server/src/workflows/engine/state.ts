import { ticketProgress } from '../ticket-progress.js'
import { type Ticket, type Workflow, type WorkflowNode, type WorkflowRun } from '@pitter/protocol'
import { Followups } from '../workflow-followups.js'
import { type EngineOptions, type Live, BRANCHING } from './types.js'

export abstract class RunState {
  protected abstract options(n: WorkflowNode): string[]
  protected abstract agent(l: Live, n: WorkflowNode, who: string, text: string, question?: string): void
  protected abstract pump(): void
  protected abstract execute(l: Live, n: WorkflowNode): void
  protected readonly lives = new Map<string, Live>()
  protected readonly every = new Map<string, number>()
  /** Run id → event chain depth (0 when a person starts it). */
  protected readonly chains = new Map<string, number>()

  constructor(protected readonly o: EngineOptions) {
    o.workflows.on('deleted', (id: string) => {
      for (const l of Array.from(this.lives.values())) if (l.wf.id === id) this.close(l, 'canceled')
    })
  }

  protected running(workflowId: string): boolean {
    return [...this.lives.values()].some((l) => l.wf.id === workflowId)
  }

  protected begin(
    wf: Workflow,
    trig: WorkflowNode,
    ticketId: string | null,
    trigger: string,
    chain = 0,
    brief?: string,
    entry?: string,
    space?: WorkflowRun['space'],
  ): string {
    const run: WorkflowRun = {
      id: this.o.newId(),
      workflowId: wf.id,
      ...(space ? { space } : {}),
      number: this.o.workflows.nextRunNumber(wf.id),
      trigger,
      ticketId,
      status: 'running',
      steps: {},
      startedAt: this.o.now(),
    }
    const l: Live = {
      run,
      wf: structuredClone(wf),
      ...(brief ? { brief } : {}),
      ...(wf.followUps !== false && !wf.id.startsWith('calendar:') ? { followups: new Followups(wf) } : {}),
      visits: new Map(),
      active: new Map(),
      pending: new Set(),
      done: false,
      traversals: [],
      chats: new Map(),
    }
    l.autoTransition = !!ticketId && trig.config.autoTransition !== false
    this.lives.set(run.id, l)
    this.chains.set(run.id, chain)
    if (this.chains.size > 500) this.chains.delete(this.chains.keys().next().value!)
    if (l.autoTransition) ticketProgress(this.o, ticketId, run.id, 'start')
    if (entry) {
      l.run.steps[trig.id] = 'done'
      this.enter(l, entry)
    } else this.complete(l, trig.id)
    this.save(l)
    return run.id
  }

  protected node(l: Live, id: string): WorkflowNode {
    return l.wf.nodes.find((n) => n.id === id)!
  }

  protected ticket(l: Live): Ticket | null {
    return l.run.ticketId ? (this.o.tickets.find(l.run.ticketId) ?? null) : null
  }

  /** A node finished: follow the edges that match the result. */
  protected complete(l: Live, id: string, outcome?: string): void {
    if (l.done) return
    // Preserve depth-first branch order without growing the JS call stack on synchronous cycles.
    const stack = l.traversals
    stack.push(this.follow(l, id, outcome))
    if (stack.length > 1) return
    try {
      while (stack.length && !l.done) {
        const next = stack.at(-1)!.next()
        if (next.done) stack.pop()
        else this.enter(l, next.value)
      }
    } finally {
      stack.length = 0
    }
    this.finishIfIdle(l)
  }

  protected releaseStep(l: Live, id: string) {
    const a = l.active.get(id)
    if (a?.kind === 'agent') a.lease?.release()
    l.active.delete(id)
  }
  private *follow(l: Live, id: string, outcome?: string): Generator<string> {
    this.releaseStep(l, id)
    l.run.steps[id] = 'done'
    const node = this.node(l, id)
    const outs = l.wf.edges.filter((e) => e.from === id)
    const next =
      BRANCHING.has(node.kind) && outcome !== undefined
        ? outs.filter((e) => (e.label ?? this.firstOutcome(node)).toLowerCase() === outcome.toLowerCase())
        : outs
    for (const e of next) yield e.to
    // A child branch may already have resumed a pending join from this snapshot.
    for (const p of Array.from(l.pending)) {
      if (l.pending.has(p)) yield p
    }
  }

  protected firstOutcome(n: WorkflowNode): string {
    if (n.kind === 'flow.condition') return 'yes'
    if (n.kind === 'flow.loop') return 'done'
    return this.options(n)[0] ?? ''
  }

  /**
   * Join: with two or more incoming edges, wait while anywhere on the paths leading to this node (not passing through it)
   * a node is still running or waiting.
   */
  protected blocked(l: Live, id: string): boolean {
    const into = (x: string) => l.wf.edges.filter((e) => e.to === x).map((e) => e.from)
    if (new Set(into(id)).size < 2) return false
    const seen = new Set<string>()
    const stack = into(id)
    while (stack.length) {
      const x = stack.pop()!
      if (x === id || seen.has(x)) continue
      seen.add(x)
      if (l.active.has(x) || l.pending.has(x)) return true
      stack.push(...into(x))
    }
    return false
  }

  protected enter(l: Live, id: string): void {
    if (l.done) return
    if (this.blocked(l, id)) {
      l.pending.add(id)
      return
    }
    l.pending.delete(id)
    this.execute(l, this.node(l, id))
  }

  protected finishIfIdle(l: Live): void {
    if (l.done || l.active.size > 0 || l.pending.size > 0) return
    if (l.followups) {
      const request = l.followups.take(this.o.teams.snapshot())
      if (l.followups.stopped) l.run.followUpStop = l.followups.stopped
      if (request) {
        const { from, to, question, memberId } = request
        const id = 'follow-' + this.o.newId()
        l.run.followUp = { from, to, number: l.followups.count }
        // Add the step only to the running copy. The saved graph and triggers are not run again.
        l.wf.nodes.push({
          id,
          kind: 'agent.assign',
          title: to,
          sub: '',
          x: 0,
          y: 0,
          config: { who: memberId, chatOnly: true },
        })
        try {
          this.agent(
            l,
            this.node(l, id),
            memberId,
            from + ' asked this follow-up. Do not treat it as approval from the user.\n' + question,
            question,
          )
        } catch (e) {
          this.fail(l, id, String(e))
        }
        return
      }
    }
    this.close(l, 'done')
  }

  protected fail(l: Live, id: string, reason: string): void {
    if (l.done) return
    const n = this.node(l, id)
    l.run.steps[id] = 'failed'
    l.run.error = `${n?.title ?? id}(${id}): ${reason}`
    this.o.log(`workflow failed: ${l.wf.name} ${l.run.error}`)
    this.close(l, 'failed')
  }

  protected close(l: Live, status: 'done' | 'failed' | 'canceled'): void {
    if (l.done) return
    l.done = true
    delete l.run.followUp
    for (const [id, a] of l.active) {
      if (a.kind === 'agent' && a.lease) {
        // A direct agent can still be editing after the run is canceled.
        const session = l.chats.get(a.memberId)
        if (session && session.sessionId === a.sessionId && this.o.detached) this.o.detached(a.lease, session)
        else if (!a.sending || !this.o.detached) a.lease.release()
      }
      if (a.kind === 'agent' || a.kind === 'async') a.abort?.abort()
      if (a.kind === 'wait') clearTimeout(a.timer)
      if (a.kind === 'video') {
        clearTimeout(a.timer)
        a.stop.abort()
        // Does nothing if the job has already ended.
        this.o.video?.cancel(a.jobId)
      }
      if (l.run.steps[id] === 'running' || l.run.steps[id] === 'waiting') l.run.steps[id] = 'skipped'
    }
    l.active.clear()
    l.pending.clear()
    this.lives.delete(l.run.id)
    l.run = ended(l.run, status, this.o.now())
    this.save(l)
    if (l.autoTransition) ticketProgress(this.o, l.run.ticketId, l.run.id, status)
    this.pump()
  }

  protected save(l: Live): void {
    if (!l.done) {
      const active = [...l.active.values()]
      if (active.length && active.every((a) => a.kind === 'agent' && (a.queued || a.awaitingLease))) l.run.queued = true
      else delete l.run.queued
      const waiting =
        l.run.queued ||
        active.some((a) => a.kind === 'human' || (a.kind === 'async' && !!a.abort) || (a.kind === 'agent' && a.waiting))
      l.run.status = waiting ? 'waiting' : 'running'
    }
    this.o.workflows.putRun({ ...l.run, steps: { ...l.run.steps } })
  }
}

export function ended(r: WorkflowRun, status: WorkflowRun['status'], at: number): WorkflowRun {
  const { need: _need, queued: _queued, ...rest } = r
  return { ...rest, status, endedAt: at }
}
