import { ticketKey, TICKET_KEY_PREFIX, type ChannelRef, type ChannelSnapshot, type HostSummary } from '@pitter/protocol'
import type { PitterState } from '../api/store.js'

export const keyOf = (w: ChannelRef) => `${w.hostId}\n${w.worktreeId}`

export type ArchiveCandidate = {
  location: string
  tickets: string[]
  threads: string[]
}

/** Completion is a reason to review a worktree, never proof that it can be removed. */
export function archiveCandidates(
  hosts: HostSummary[],
  { trees, tickets, runs }: Pick<PitterState, 'trees' | 'tickets' | 'runs'>,
  channels?: ChannelSnapshot,
) {
  const sources = new Map<string, Set<string>>()
  const busy = activeWorkflowFolders(runs)
  function record(ref: ChannelRef, source: string, done: boolean) {
    const key = keyOf(ref)
    if (!done) {
      busy.add(key)
      return
    }
    const found = sources.get(key) ?? new Set<string>()
    found.add(source)
    sources.set(key, found)
  }

  collectTickets({ tickets, runs }, record)
  if (channels) collectThreads(channels, record)

  const result = new Map<string, ArchiveCandidate>()
  for (const host of hosts) {
    if (host.state !== 'connected') continue
    for (const repo of trees[host.id] ?? []) {
      if (repo.folderOnly || repo.kind === 'krill') continue
      for (const tree of repo.worktrees) {
        const key = keyOf({ hostId: host.id, worktreeId: tree.id })
        const found = sources.get(key)
        if (!found || busy.has(key) || tree.isMain || tree.pinned) continue
        const keys = [...found].filter((id) => id.startsWith(TICKET_KEY_PREFIX + '-'))
        result.set(key, {
          location: [host.name, repo.name, tree.displayName].join(' / '),
          tickets: keys,
          threads: [...found].filter((id) => !id.startsWith(TICKET_KEY_PREFIX + '-')),
        })
      }
    }
  }
  return result
}

function activeWorkflowFolders(runs: PitterState['runs']) {
  const busy = new Set<string>()
  // Another workflow can reuse a completed request's folder without owning its ticket or thread.
  for (const run of runs) {
    if (run.status !== 'running' && run.status !== 'waiting') continue
    if (run.space) busy.add(keyOf(run.space))
    for (const session of run.sessions ?? []) busy.add(keyOf(session))
    if (run.kind === 'dag') {
      for (const { hostId, worktreeId } of run.tasks) {
        if (hostId && worktreeId) busy.add(keyOf({ hostId, worktreeId }))
      }
    }
  }
  return busy
}

type RecordSource = (ref: ChannelRef, source: string, done: boolean) => void

function collectTickets({ tickets, runs }: Pick<PitterState, 'tickets' | 'runs'>, record: RecordSource) {
  const workflows = new Map(runs.map((r) => [r.id, r]))
  for (const ticket of tickets) {
    const run = ticket.runId ? workflows.get(ticket.runId) : undefined
    const ref = ticket.session ?? run?.space ?? ticket.workspace
    if (ref) record(ref, ticketKey(ticket), ticket.status === 'done' && (!run || run.status === 'done'))
  }
}

export const threadKey = (m: { roomId: string; threadId: string }) => JSON.stringify([m.roomId, m.threadId])

function collectThreads(channels: ChannelSnapshot, record: RecordSource) {
  const threads = new Map(channels.messages.map((m) => [m.id, threadKey(m)]))
  const unfinished = new Set<string>()
  for (const run of channels.runs) {
    const thread = threads.get(run.messageId)
    if (thread && (run.state !== 'done' || run.workers?.some((w) => w.state !== 'done'))) unfinished.add(thread)
  }
  for (const run of channels.runs) {
    const thread = threads.get(run.messageId)
    const done = !!thread && !unfinished.has(thread)
    if (run.ref) record(run.ref, thread ?? '', done)
    for (const w of run.workers ?? []) {
      if (w.worktreeId) record({ hostId: w.hostId, worktreeId: w.worktreeId }, thread ?? '', done)
    }
  }
}
