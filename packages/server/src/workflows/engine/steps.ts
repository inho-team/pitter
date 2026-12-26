import { CHECK_OPTIONS, TICKET_STATUSES, fillVars, ticketKey, type Ticket, type WorkflowNode } from '@pitter/protocol'
import { type Live, MAX_VISITS_PER_NODE, StepError } from './types.js'
import { AgentSteps } from './agents.js'

export abstract class WorkflowSteps extends AgentSteps {
  protected execute(l: Live, n: WorkflowNode): void {
    // Count actual executions, including resumed joins. A full loop needs one last visit to take "done".
    const limit = MAX_VISITS_PER_NODE + (n.kind === 'flow.loop' ? 1 : 0)
    const visits = (l.visits.get(n.id) ?? 0) + 1
    if (visits > limit) return this.fail(l, n.id, `A node was visited more than ${limit} times (endless loop)`)
    l.visits.set(n.id, visits)
    try {
      this.run(l, n)
    } catch (e) {
      this.fail(l, n.id, e instanceof Error ? e.message : String(e))
    }
  }

  private run(l: Live, n: WorkflowNode): void {
    const c = n.config
    const ticket = this.ticket(l)
    switch (n.kind) {
      case 'trigger.ticket':
      case 'trigger.schedule':
      case 'trigger.manual':
      case 'flow.parallel':
        return this.complete(l, n.id)
      case 'agent.assign':
      case 'agent.review':
      case 'agent.lead': {
        const who = n.kind === 'agent.lead' && !c.who ? 'lead' : String(c.who ?? 'assignee')
        return this.agent(l, n, who, fillVars(String(c.instructions ?? ''), ticket) || n.title)
      }
      default:
        return this.command(l, n, ticket)
    }
  }
  private command(l: Live, n: WorkflowNode, ticket: Ticket | null): void {
    const c = n.config
    switch (n.kind) {
      case 'action.git':
        return this.agent(
          l,
          n,
          String(c.who ?? 'previous'),
          `Commit your changes${c.message ? ` with the message "${String(c.message)}"` : ' with a clear message'} and push the current branch.`,
        )
      case 'action.pr':
        return this.agent(
          l,
          n,
          String(c.who ?? 'previous'),
          `Open a pull request from the current branch into ${String(c.base ?? 'main')}. Reply with the PR link.`,
        )
      case 'action.shell': {
        const cmd = String(c.command ?? '').trim()
        if (!cmd) throw new StepError('The command is empty')
        return this.agent(
          l,
          n,
          String(c.who ?? 'previous'),
          `Run this command in the worktree and report the exit code and the last lines of output:\n${cmd}`,
        )
      }

      default:
        return this.flow(l, n, ticket)
    }
  }
  private flow(l: Live, n: WorkflowNode, ticket: Ticket | null): void {
    const c = n.config
    switch (n.kind) {
      case 'flow.condition': {
        const field = c.field === 'status' ? 'status' : 'tag'
        const want = String(c.equals ?? '').toLowerCase()
        const ok = !!ticket && String(ticket[field]).toLowerCase() === want
        return this.complete(l, n.id, ok ? 'yes' : 'no')
      }
      case 'flow.loop': {
        const max = Math.min(MAX_VISITS_PER_NODE, Math.max(1, Math.floor(Number(c.max ?? 3)) || 3))
        const count = l.visits.get(n.id)!
        return this.complete(l, n.id, count <= max ? 'again' : 'done')
      }
      case 'flow.wait': {
        const sec = Number(c.seconds ?? 60)
        if (!Number.isFinite(sec) || sec < 0 || sec > 86_400)
          throw new StepError(`The wait time is not valid: ${String(c.seconds)}`)
        l.run.steps[n.id] = 'running'
        l.active.set(n.id, {
          kind: 'wait',
          timer: setTimeout(() => {
            this.complete(l, n.id)
            this.save(l)
          }, sec * 1000),
        })
        return
      }
      case 'human.check':
      case 'human.ask': {
        const options = this.options(n)
        if (options.length === 0) throw new StepError('There are no options')
        l.run.need = { nodeId: n.id, prompt: fillVars(String(c.prompt ?? n.title), ticket), options }
        l.run.steps[n.id] = 'waiting'
        l.active.set(n.id, { kind: 'human' })
        return
      }

      default:
        return this.action(l, n, ticket)
    }
  }
  private action(l: Live, n: WorkflowNode, ticket: Ticket | null): void {
    const c = n.config
    switch (n.kind) {
      case 'action.status': {
        if (!l.run.ticketId || !ticket) throw new StepError('This run started without a ticket')
        const status = TICKET_STATUSES.find((s) => s === c.status)
        if (!status) throw new StepError(`Unknown ticket status: ${String(c.status)}`)
        this.o.tickets.patch(l.run.ticketId, { status }, l.run.id)
        return this.complete(l, n.id)
      }
      case 'action.notify':
        this.o.workflows.emit('notice', fillVars(String(c.text ?? '') || n.title, ticket))
        return this.complete(l, n.id)
      case 'action.http': {
        const url = String(c.url ?? '')
        if (!/^https?:\/\//.test(url)) throw new StepError(`The address is not http(s): ${url}`)
        if (!this.o.approvals) throw new StepError('Approval unavailable')
        const abort = new AbortController()
        l.run.steps[n.id] = 'waiting'
        l.active.set(n.id, { kind: 'async', abort })
        const body = JSON.stringify({ workflow: l.wf.name, run: l.run.id, ticket: ticket ? ticketKey(ticket) : null })
        void this.o.approvals
          .wait({
            operation: n.kind,
            signal: abort.signal,
            summary: 'HTTP POST',
            target: url,
            impact: body,
            run: l.run.id,
          })
          .then((state) => {
            if (l.done || abort.signal.aborted || state !== 'approved') throw new StepError('Approval: ' + state)
            l.run.steps[n.id] = 'running'
            l.active.set(n.id, { kind: 'async' })
            this.save(l)
            return this.o.fetch(url, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body,
              redirect: 'error',
              signal: AbortSignal.timeout(10_000),
            })
          })
          .then((r) => {
            if (!r.ok) throw new StepError(`HTTP ${r.status}`)
            this.complete(l, n.id)
          })
          .catch((e: Error) => this.fail(l, n.id, e.message))
          .finally(() => this.save(l))
        return
      }

      default:
        return this.video(l, n, ticket)
    }
  }
  private video(l: Live, n: WorkflowNode, ticket: Ticket | null): void {
    const c = n.config
    switch (n.kind) {
      case 'action.video': {
        const video = this.o.video
        if (!video) throw new StepError('This server has no video engine')
        const episode = fillVars(String(c.episode ?? ''), ticket).trim()
        if (!episode) throw new StepError('There is no path to the episode file (episode.json)')
        const min = Number(c.timeoutMin ?? 60)
        if (!Number.isFinite(min) || min < 1 || min > 720)
          throw new StepError(`The wait time is not valid: ${String(c.timeoutMin)}`)
        let jobId: string
        try {
          jobId = video.start({ episode, final: c.final === true })
        } catch (e) {
          throw new StepError((e as Error).message)
        }
        const stop = new AbortController()
        // On close, the render stops too.
        const timer = setTimeout(
          () => this.fail(l, n.id, `The render did not finish within ${min} minutes and was stopped`),
          min * 60_000,
        )
        l.run.steps[n.id] = 'running'
        l.active.set(n.id, { kind: 'video', jobId, timer, stop })
        void video
          .wait(jobId, stop.signal)
          .then((r) => {
            if (l.done || r.status === 'aborted') return
            clearTimeout(timer)
            if (r.status === 'done') return this.complete(l, n.id)
            this.fail(l, n.id, r.status === 'canceled' ? 'The render was canceled' : r.error || 'The render failed')
          })
          .catch((e: Error) => this.fail(l, n.id, e.message))
          .finally(() => this.save(l))
        return
      }
      default:
        throw new StepError(`This node cannot run: ${n.id}(${n.kind})`)
    }
  }

  protected options(n: WorkflowNode): string[] {
    if (n.kind === 'human.check') return [...CHECK_OPTIONS]
    const o = n.config.options
    return Array.isArray(o) ? o.map(String).filter(Boolean) : []
  }
}
