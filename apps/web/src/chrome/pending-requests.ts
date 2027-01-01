import type { ApprovalRequest, ChannelSnapshot, WorkflowRun } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'

type Session = { hostId: string; sessionId: string }
type Target = { approvalId: string } | { run: string } | Session
export type Thread = { roomId: string; threadId: string }

export function alertThread(
  data: ChannelSnapshot,
  target: Target,
  approvals: ApprovalRequest[] = [],
): Thread | undefined {
  const request =
    'approvalId' in target ? approvals.find((a) => a.id === target.approvalId && a.state === 'pending') : undefined
  const runId = 'run' in target ? target.run : request?.run
  const session = 'sessionId' in target ? target : request?.session
  const same = (s: Session) => !!session && s.hostId === session.hostId && s.sessionId === session.sessionId
  const linked = data.runs.filter((r) =>
    request?.channelRunId
      ? r.id === request.channelRunId
      : runId
        ? r.flow?.runId === runId
        : session && r.workers?.some(same),
  )
  const ids = new Set(linked.map((r) => r.messageId))
  const matches: Thread[] = data.messages.filter((m) => ids.has(m.id))
  if (!matches.length && session && !request?.channelRunId && !runId) matches.push(...data.sessions.filter(same))
  const first = matches[0]
  if (!first || matches.some((m) => m.roomId !== first.roomId || m.threadId !== first.threadId)) return
  if (data.messages.some((m) => m.roomId === first.roomId && m.threadId === first.threadId)) return first
}

export function openThread(store: PitterStore, thread: Thread) {
  store.openRoom(thread.roomId)
  const tab = store.get().activeTabId
  if (tab) store.showThread(tab, thread.threadId)
}

export function pendingRequests(data: ChannelSnapshot, approvals: ApprovalRequest[] | undefined, runs: WorkflowRun[]) {
  const requests = (approvals ?? []).filter((r) => r.state === 'pending')
  const decisions = runs.filter(
    (r) => r.status === 'waiting' && !r.queued && r.need && !requests.some((a) => a.run === r.id),
  )
  const covered = new Set([...decisions.map((d) => d.id), ...requests.map((r) => r.run).filter(Boolean)])
  const messages = new Map(data.messages.map((m) => [m.id, m]))
  const threads = new Map<string, ChannelSnapshot['messages'][number]>()
  for (const job of data.runs) {
    if (
      job.state !== 'waiting' ||
      (job.flow && covered.has(job.flow.runId)) ||
      requests.some((a) => a.channelRunId === job.id)
    )
      continue
    const msg = messages.get(job.messageId)
    if (msg) threads.set(JSON.stringify([msg.roomId, msg.threadId]), msg)
  }
  return { requests, decisions, threads: [...threads.values()] }
}
