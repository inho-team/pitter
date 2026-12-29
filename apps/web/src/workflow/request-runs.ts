import { createContext } from 'react'
import { emptyChannels, type ChannelSnapshot, type ChannelRun, type Ticket, type WorkflowRun } from '@pitter/protocol'

export const RequestChannels = createContext<ChannelSnapshot>(emptyChannels())

function only<T>(items: T[]) {
  return items.length === 1 ? items[0] : undefined
}

export function channelStatus(job: ChannelRun, runs: WorkflowRun[]) {
  const flow = job.flow
  if (!flow) return job.state
  const run = only(runs.filter((r) => r.id === flow.runId && r.workflowId === flow.id))
  if (!run) return job.state
  // Channel polls and workflow snapshots can arrive in either order. Never reopen a finished request.
  if (run.status === 'waiting' || run.status === 'running') {
    if (job.state === 'done' || job.state === 'failed') return job.state
    if (run.queued) return 'queued'
  }
  return run.status
}

type Ref = { hostId: string; sessionId: string }
const same = (a: Ref, b: Ref) => a.hostId === b.hostId && a.sessionId === b.sessionId

type Owner = Pick<Ticket, 'id' | 'thread' | 'workspace'>
type Thread = NonNullable<Owner['thread']>
const sameThread = (a: Thread, b: Thread) => a.roomId === b.roomId && a.threadId === b.threadId

function matchesWorkChannel(data: ChannelSnapshot, run: WorkflowRun, at: Ref) {
  const bindings = data.sessions.filter((s) => same(s, at))
  const jobs = data.runs.filter((j) => j.flow?.runId === run.id)
  if (!bindings.length && !jobs.length) return true

  const binding = only(bindings)
  const job = only(jobs)
  if (binding?.workflowRun !== run.id || job?.flow?.id !== run.workflowId) return false
  if (job.ref && job.ref.hostId !== at.hostId) return false
  if (run.space && run.space.hostId !== at.hostId) return false
  const msg = only(data.messages.filter((m) => m.id === job.messageId))
  return !!msg && sameThread(msg, binding)
}

// Session IDs are local to a host. Never guess the latest owner of a reused session.
export function workOutcome(data: ChannelSnapshot, runs: WorkflowRun[], at: Ref, startedAt?: number, endedAt?: number) {
  const run = only(runs.filter((r) => r.sessions?.some((s) => same(s, at))))
  if (!run || run.status === 'running' || run.status === 'waiting') return
  if (endedAt !== undefined && endedAt < run.startedAt) return
  if (startedAt !== undefined && run.endedAt !== undefined && startedAt > run.endedAt) return
  if (!matchesWorkChannel(data, run, at)) return
  if (data.runs.some((j) => j.workers?.some((w) => same(w, at)))) return
  return run.status
}

function ticketThread(data: ChannelSnapshot, tickets: Owner[], ticket: Owner) {
  const thread = ticket.thread
  if (!thread || !only(tickets.filter((t) => t.thread && sameThread(t.thread, thread)))) return
  if (data.messages.some((m) => m.id === thread.threadId && sameThread(m, thread))) return thread
}

function matchesTicketSession(
  data: ChannelSnapshot,
  runs: WorkflowRun[],
  run: WorkflowRun,
  thread: Thread,
  sessionId: string,
  hostId: string | undefined,
) {
  const session = only(run.sessions?.filter((s) => s.sessionId === sessionId) ?? [])
  if (!session || (hostId !== undefined && session.hostId !== hostId)) return false
  if (runs.some((other) => other.id !== run.id && other.sessions?.some((s) => same(s, session)))) return false
  const binding = only(data.sessions.filter((s) => same(s, session)))
  return binding?.workflowRun === run.id && sameThread(binding, thread)
}

function followUpRun(data: ChannelSnapshot, runs: WorkflowRun[], ticket: Owner, thread: Thread, job: ChannelRun) {
  const flow = job.flow
  if (!flow || (job.ticketId && job.ticketId !== ticket.id)) return
  if (!only(data.messages.filter((m) => m.id === job.messageId))) return
  if (!only(data.runs.filter((j) => j.flow?.runId === flow.runId))) return
  const run = only(runs.filter((r) => r.id === flow.runId))
  if (!run || run.workflowId !== flow.id || run.ticketId) return
  const hosts = [ticket.workspace?.hostId, job.ref?.hostId, run.space?.hostId].filter(Boolean)
  if (new Set(hosts).size > 1) return
  if (job.sessionId && !matchesTicketSession(data, runs, run, thread, job.sessionId, hosts[0])) return
  if (data.sessions.some((s) => s.workflowRun === run.id && !sameThread(s, thread))) return
  return run
}

export function ticketRuns(data: ChannelSnapshot, runs: WorkflowRun[], tickets: Owner[], id: string) {
  const ticket = tickets.find((t) => t.id === id)
  const thread = ticket && ticketThread(data, tickets, ticket)
  const linked = new Set<string>()
  if (ticket && thread) {
    const messages = new Set(data.messages.filter((m) => sameThread(m, thread)).map((m) => m.id))
    for (const job of data.runs) {
      if (!messages.has(job.messageId)) continue
      const run = followUpRun(data, runs, ticket, thread, job)
      if (run) linked.add(run.id)
    }
  }
  return runs.filter((r) => r.ticketId === id || linked.has(r.id))
}
