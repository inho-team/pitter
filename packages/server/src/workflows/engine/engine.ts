import { attachPullRequest, reportedPullRequest } from '../ticket-pr.js'
import type { Active, Live } from './types.js'
import { DagScheduler } from '../dag.js'
import { ended } from './state.js'
import {
  calendarTrigger,
  nodeGroup,
  ticketKey,
  unrunnable,
  type Ticket,
  type Workflow,
  type WorkflowNode,
} from '@pitter/protocol'
import { TeamBadInput } from '../../teams/teams.js'
import { type TicketEvent, MAX_CHAIN } from './types.js'
import { WorkflowSteps } from './steps.js'

/**
 * Workflow runner. Runs nodes in order; an agent step counts as done when its session has worked and then rests.
 * A node with two or more incoming edges is delayed while an earlier node of this run is still running (a join).
 */
export class WorkflowEngine extends WorkflowSteps {
  readonly dag = new DagScheduler(this.o)

  /** Manual run (Test run). Works even when the workflow is off. */
  start(workflowId: string): string {
    const wf = this.o.workflows.workflow(workflowId)
    const bad = unrunnable(wf)
    if (bad.length > 0)
      throw new TeamBadInput(`Some nodes cannot run yet: ${bad.map((n) => `${n.id}(${n.kind})`).join(', ')}`)
    const trig =
      wf.nodes.find((n) => n.kind === 'trigger.manual') ?? wf.nodes.find((n) => nodeGroup(n.kind) === 'trigger')
    if (!trig) throw new TeamBadInput('There is no trigger node')
    return this.begin(wf, trig, null, 'Manual run')
  }

  /** Creates a one-step run without changing the member's existing workflow. */
  startCalendarAgent(job: { id: string; memberId: string; title: string; note: string; ticketId: string }): string {
    const id = 'calendar:' + job.id
    if (this.running(id)) throw new TeamBadInput('This scheduled job is already running.')
    if (job.ticketId && !this.o.tickets.find(job.ticketId)) throw new TeamBadInput('The linked ticket was deleted.')
    const start: WorkflowNode = {
      id: 'start',
      kind: 'trigger.schedule',
      title: job.title,
      sub: '',
      config: {},
      x: 0,
      y: 0,
    }
    const assign: WorkflowNode = {
      ...start,
      id: 'task',
      kind: 'agent.assign',
      config: { who: job.memberId, instructions: [job.title, job.note.trim()].filter(Boolean).join('\n\n') },
    }
    const wf: Workflow = {
      id,
      name: job.title,
      scope: 'member',
      ownerId: job.memberId,
      on: true,
      updatedAt: this.o.now(),
      nodes: [start, assign],
      edges: [{ id: 'edge', from: start.id, to: assign.id }],
    }
    return this.begin(wf, start, job.ticketId || null, 'Calendar ' + job.id)
  }

  startScheduled(id: string, ticketId: string, eventId: string, time: string, brief = ''): string {
    const wf = this.o.workflows.workflow(id)
    const trig = calendarTrigger(wf, ticketId, time)
    if (!trig || (ticketId && !this.o.tickets.find(ticketId)))
      throw new TeamBadInput('It did not run because the schedule conditions changed.')
    if (this.running(id)) throw new TeamBadInput('This workflow is already running.')
    if (wf.process && brief.trim()) {
      const snapshot = structuredClone(wf)
      for (const node of snapshot.nodes)
        if (node.kind.startsWith('agent.'))
          node.config.instructions = String(node.config.instructions || node.title) + '\n\n' + brief
      return this.begin(snapshot, trig, ticketId || null, 'Calendar ' + eventId)
    }
    return this.begin(wf, trig, ticketId || null, 'Calendar ' + eventId)
  }

  decide(runId: string, option: string): void {
    const l = this.lives.get(runId)
    const need = l?.run.need
    if (!l || !need) throw new TeamBadInput(`This run is not waiting for a decision: ${runId}`)
    if (!need.options.includes(option)) throw new TeamBadInput(`Unknown option: ${option}`)
    delete l.run.need
    this.complete(l, need.nodeId, option)
    this.save(l)
  }

  cancel(runId: string): void {
    const l = this.lives.get(runId)
    if (l) return this.close(l, 'canceled')
    const r = this.o.workflows.run(runId)
    if (r.kind === 'dag') return this.dag.cancel(r)
    if (r.status === 'running' || r.status === 'waiting') this.o.workflows.putRun(ended(r, 'canceled', this.o.now()))
  }

  /** When the server starts again: runs in progress cannot continue, so close them. */
  recover(): void {
    for (const r of this.o.workflows.snapshot().runs)
      if (r.kind === 'dag') this.dag.recover(r)
      else if (r.status === 'running' || r.status === 'waiting')
        this.o.workflows.putRun({ ...ended(r, 'failed', this.o.now()), error: 'Stopped because the server restarted' })
  }

  matchesProgress(ticket: Ticket) {
    const ev: TicketEvent = { kind: 'status', ticket: { ...ticket, status: 'progress' } }
    return this.o.workflows
      .list()
      .some((w) => w.on && w.nodes.some((n) => n.kind === 'trigger.ticket' && this.matches(w, n, ev)))
  }
  /** Return the last successful ID, null if all matches were busy or failed, undefined for no match. */
  onTicket(ev: TicketEvent): string | null | undefined {
    if (
      ev.silent ||
      (ev.kind === 'comment' &&
        (ev.ticket.source === 'external' ||
          ev.ticket.status === 'done' ||
          (ev.comment?.authorId && ev.comment.authorId === ev.ticket.assigneeId)))
    )
      return
    let started: string | null | undefined
    const by = ev.by ? this.workflowOfRun(ev.by) : undefined
    // Count the chain length so workflows do not trigger each other forever through ticket states.
    const chain = ev.by ? (this.chains.get(ev.by) ?? 0) + 1 : 0
    if (chain > MAX_CHAIN) {
      this.o.log(`workflow chain exceeded ${MAX_CHAIN} and stops: ${ticketKey(ev.ticket)}`)
      return
    }
    for (const wf of this.o.workflows.list()) {
      if (!wf.on || wf.id === by) continue
      const trig = wf.nodes.find((n) => n.kind === 'trigger.ticket' && this.matches(wf, n, ev))
      if (!trig) continue
      started ??= null
      if (this.running(wf.id)) continue
      try {
        started = this.begin(wf, trig, ev.ticket.id, `${ticketKey(ev.ticket)} · ${ev.kind}`, chain)
      } catch {
        this.o.log(`Could not start workflow ${wf.id} for ${ticketKey(ev.ticket)}`)
      }
    }
    return started
  }

  /** When an agent's state changed (watcher 'agents'). */
  onAgents(): void {
    for (const l of Array.from(this.lives.values())) {
      let changed = false
      for (const [id, a] of Array.from(l.active)) {
        if (a.kind !== 'agent' || a.reading || !a.sessionId || !a.hostId) continue
        const st = this.o.agents.status(a.hostId, a.sessionId)
        if (st === 'working') {
          if (!a.saw || a.waiting) changed = true
          a.saw = true
          a.waiting = false
          l.run.steps[id] = 'running'
        } else if (st === 'attention') {
          if (!a.waiting) changed = true
          a.saw = true
          a.waiting = true
          l.run.steps[id] = 'waiting'
        } else if (!a.receipt && a.saw && st === 'idle') {
          // Briefly missing from the list (undefined) or unknown is not an end. A vanished session is closed by the time limit.
          if (a.prMarker && l.run.ticketId) void this.readPr(l, id, a, l.run.ticketId)
          else this.complete(l, id)
          changed = true
        }
        if (l.done) break
      }
      if (changed) this.save(l)
    }
    // If a step finished, send the steps that were waiting for that member.
    this.pump()
  }

  private async readPr(l: Live, id: string, a: Extract<Active, { kind: 'agent' }>, ticketId: string) {
    a.reading = true
    try {
      const entries = await this.o.agents.read?.(a.hostId!, a.sessionId!)
      if (entries && !l.done && l.active.get(id) === a) {
        const link = reportedPullRequest(entries, a.prMarker!)
        if (link) attachPullRequest(this.o, ticketId, l.run.id, link)
      }
    } catch {
      this.o.log('Could not read the pull request result for ' + l.run.id)
    }
    if (l.done || l.active.get(id) !== a) return
    this.complete(l, id)
    this.save(l)
    this.pump()
  }

  /** Periodic check: agent time limits and Schedule triggers. */
  tick(now: number): void {
    this.dag.tick(now)
    for (const l of Array.from(this.lives.values()))
      for (const [id, a] of l.active)
        if (a.kind === 'agent' && now > a.deadline) {
          this.fail(l, id, 'The time limit passed')
          break
        }
    const d = new Date(now)
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const minute = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()} ${hhmm}`
    for (const wf of this.o.workflows.list()) {
      if (!wf.on) continue
      for (const n of wf.nodes) {
        if (n.kind !== 'trigger.schedule') continue
        if (
          typeof n.config.daily === 'string' &&
          n.config.daily === hhmm &&
          this.o.workflows.claimDaily(wf.id, n.id, minute)
        ) {
          if (!this.running(wf.id)) this.begin(wf, n, null, `Daily ${hhmm}`)
        }
        const mins = Number(n.config.everyMinutes)
        if (Number.isFinite(mins) && mins >= 1 && this.o.workflows.claimInterval(wf.id, n.id, now, mins * 60_000)) {
          if (!this.running(wf.id)) this.begin(wf, n, null, `Every ${mins} min`)
        }
      }
    }
  }

  private workflowOfRun(runId: string): string | undefined {
    const l = this.lives.get(runId)
    if (l) return l.wf.id
    try {
      return this.o.workflows.run(runId).workflowId
    } catch {
      return undefined
    }
  }

  private matches(wf: Workflow, n: WorkflowNode, ev: TicketEvent): boolean {
    const c = n.config
    const t = ev.ticket
    if ((c.event ?? 'status') !== ev.kind) return false
    if (typeof c.status === 'string' && c.status && t.status !== c.status) return false
    if (typeof c.tag === 'string' && c.tag && t.tag.toLowerCase() !== c.tag.toLowerCase()) return false
    if (typeof c.memberId === 'string' && c.memberId && t.assigneeId !== c.memberId) return false
    return this.matchesScope(wf, n, t)
  }
  private matchesScope(wf: Workflow, n: WorkflowNode, t: Ticket): boolean {
    const c = n.config
    if (wf.scope === 'member' && !c.memberId && t.assigneeId !== wf.ownerId) return false
    if (wf.scope === 'team') {
      if (t.teamId && t.teamId !== wf.ownerId) return false
      const team = this.o.teams.snapshot().teams.find((x) => x.id === wf.ownerId)
      if (team?.pickUp === 'assigned' && !(t.assigneeId && team.memberIds.includes(t.assigneeId))) return false
      // If the trigger names its own label, look only at that label.
      if (team?.pickUp === 'label' && !c.tag && t.tag.trim().toLowerCase() !== team.name.trim().toLowerCase())
        return false
    }
    return true
  }

  startChat(id: string, brief: string, workspace?: { hostId: string; worktreeId: string }, recheck = false) {
    const wf = structuredClone(this.o.workflows.workflow(id))
    for (const n of wf.nodes)
      if (n.kind.startsWith('agent.') && n.config.chatOnly !== true) {
        if (!workspace && !n.config.workspace) throw new TeamBadInput('Choose a worktree to run in.')
        n.config.workspace ??= workspace
        n.config.chatOnly = false
      }
    const trig =
      wf.nodes.find((n) => n.kind === 'trigger.manual') ?? wf.nodes.find((n) => n.kind === 'trigger.schedule')
    if (!trig || !wf.on || !wf.chatRule?.trim() || unrunnable(wf).length)
      throw new TeamBadInput('The conditions for running from chat changed.')
    if (recheck) {
      const reviews = wf.nodes.filter(
        (n) =>
          Array.isArray(n.config.reviewTargets) &&
          n.config.reviewTargets.length &&
          !wf.edges.some((e) => e.from === n.id),
      )
      const last = reviews[0]
      if (reviews.length !== 1 || !last || last.config.chatOnly !== false)
        throw new TeamBadInput('Check the final review step.')
      return this.begin(wf, trig, null, 'Re-review', 0, brief, last.id, workspace)
    }
    return this.begin(wf, trig, null, 'Chat', 0, brief, undefined, workspace)
  }
}
