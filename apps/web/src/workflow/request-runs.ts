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
  return run?.status === 'canceled' || run?.status === 'failed' || run?.status === 'done' ? run.status : job.state
}

type Ref = { hostId: string; sessionId: string }
const same = (a: Ref, b: Ref) => a.hostId === b.hostId && a.sessionId === b.sessionId

// Session IDs are local to a host. Never guess the latest owner of a reused session.
export function workOutcome(data: ChannelSnapshot, runs: WorkflowRun[], at: Ref, startedAt?: number, endedAt?: number) {
  const run = only(runs.filter((r) => r.sessions?.some((s) => same(s, at))))
  if (!run || run.status === 'running' || run.status === 'waiting') return
  if (endedAt !== undefined && endedAt < run.startedAt) return
  if (startedAt !== undefined && run.endedAt !== undefined && startedAt > run.endedAt) return
  const bindings = data.sessions.filter((s) => same(s, at))
  const binding = only(bindings)
  if (bindings.length && binding?.workflowRun !== run.id) return
  const jobs = data.runs.filter((j) => j.flow?.runId === run.id)
  if (binding || jobs.length) {
    const job = only(jobs)
    const msg = job && only(data.messages.filter((m) => m.id === job.messageId))
    if (
      !binding ||
      !msg ||
      job?.flow?.id !== run.workflowId ||
      (job.ref && job.ref.hostId !== at.hostId) ||
      (run.space && run.space.hostId !== at.hostId) ||
      msg.roomId !== binding.roomId ||
      msg.threadId !== binding.threadId
    )
      return
  }
  if (data.runs.some((j) => j.workers?.some((w) => same(w, at)))) return
  return run.status
}

type Owner = Pick<Ticket, 'id' | 'thread' | 'workspace'>
export function ticketRuns(data: ChannelSnapshot, runs: WorkflowRun[], tickets: Owner[], id: string) {
  const ticket = tickets.find((t) => t.id === id)
  const thread = ticket?.thread
  const here = (m: NonNullable<Owner['thread']>) => m.roomId === thread?.roomId && m.threadId === thread.threadId
  const linked = new Set<string>()
  if (
    thread &&
    only(tickets.filter((t) => t.thread && here(t.thread))) &&
    data.messages.some((m) => here(m) && m.id === thread.threadId)
  ) {
    const messages = new Set(data.messages.filter(here).map((m) => m.id))
    for (const job of data.runs) {
      const flow = job.flow
      if (!flow || !messages.has(job.messageId) || (job.ticketId && job.ticketId !== id)) continue
      if (!only(data.messages.filter((m) => m.id === job.messageId))) continue
      if (!only(data.runs.filter((j) => j.flow?.runId === flow.runId))) continue
      const run = only(runs.filter((r) => r.id === flow.runId))
      if (!run || run.workflowId !== flow.id || run.ticketId) continue
      const hosts = [ticket.workspace?.hostId, job.ref?.hostId, run.space?.hostId].filter(Boolean)
      if (new Set(hosts).size > 1) continue
      if (job.sessionId) {
        const session = only(run.sessions?.filter((s) => s.sessionId === job.sessionId) ?? [])
        if (!session || (hosts.length && session.hostId !== hosts[0])) continue
        if (runs.some((other) => other.id !== run.id && other.sessions?.some((s) => same(s, session)))) continue
        const binding = only(data.sessions.filter((s) => same(s, session)))
        if (!binding || binding.workflowRun !== run.id || !here(binding)) continue
      }
      if (data.sessions.some((s) => s.workflowRun === run.id && !here(s))) continue
      linked.add(run.id)
    }
  }
  return runs.filter((r) => r.ticketId === id || linked.has(r.id))
}
