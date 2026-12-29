import { missingGitTarget, missingWorktree } from '../shared/http.js'
import { createHash } from 'node:crypto'
import type { PendingAsk, ApprovalRequest } from '@pitter/protocol'
import type { WsOptions } from './ws-options.js'
import { Approvals } from '../shared/approvals.js'
import { AskWatcher } from '../agents/asks.js'

type Services = Pick<WsOptions, 'hosts' | 'deps' | 'agents' | 'watcher' | 'teams' | 'log'>

export function approvalService(
  { hosts }: Pick<Services, 'hosts'>,
  notify: (id: string, quick: boolean, session?: ApprovalRequest['session']) => void,
) {
  return new Approvals(notify, async ({ hostId, worktreeId }) => {
    const { conn, git } = hosts.gitFor(hostId)
    const status = await git.status(conn, worktreeId).catch((e: unknown) => {
      if (missingGitTarget(e)) throw new Error(missingWorktree.message)
      throw e
    })
    if (status.incomplete) throw new Error('Incomplete workspace snapshot')
    const hash = createHash('sha256').update(JSON.stringify(status))
    for (const change of status.changes) {
      const diff = await git.diff(conn, worktreeId, change.path, change.area === 'staged')
      if (diff.kind !== 'text') throw new Error('Incomplete diff')
      hash.update(JSON.stringify(diff))
    }
    return hash.digest('hex')
  })
}

export function watchAssistant(
  { deps, hosts, agents, watcher, teams, log }: Services,
  approvals: Approvals,
  question: (s: import('@pitter/protocol').AgentSummary, item: PendingAsk['item']) => void,
) {
  const active = new Map<string, AbortController>()
  const assistant = teams.assistant
  const include = ({ hostId, sessionId }: { hostId: string; sessionId: string }) => {
    const current = watcher.find(hostId, sessionId)
    return (
      !!current &&
      [assistant.session, ...assistant.past].some(
        (binding) =>
          binding?.hostId === hostId && binding.sessionId === sessionId && binding.worktreeId === current.worktreeId,
      )
    )
  }
  const asks = new AskWatcher({ watcher, relay: agents, log, include })
  const request = async ({ hostId, sessionId, item }: PendingAsk, signal: AbortSignal) => {
    const card = item.approval!
    const workspace = watcher.find(hostId, sessionId)
    if (!workspace || item.historical) return
    const session = { hostId, sessionId, itemId: item.id, revision: item.revision }
    const allow = card.options.find((o) => o.intent === 'allow_once')
    const deny = card.options.find((o) => o.intent === 'reject_once')
    const impact = [card.description, card.reason, card.requiredPath, card.detail].filter(Boolean).join('\n')
    const state =
      allow && card.detail?.trim()
        ? await approvals.wait({
            operation: 'agent.tool',
            summary: card.title,
            impact,
            session,
            workspace: { hostId, worktreeId: workspace.worktreeId },
            target: card.requiredPath || workspace.worktreeId,
            signal,
          })
        : 'denied'
    if (signal.aborted || !include(session)) return
    const choice = state === 'approved' ? allow : deny
    if (!choice) return
    if (hosts.localSessions && hosts.localProjects(hostId))
      return hosts.localSessions.approve({ v: 1, type: 'agent.approve', ...session, optionId: choice.id })
    const fence = agents.approvalFence(hostId, sessionId, item.id, item.revision)
    await deps.respondApproval(hosts.connection(hostId), sessionId, fence, {
      itemId: item.id,
      revision: item.revision,
      optionId: choice.id,
    })
  }
  teams.on('teams', asks.refresh)
  const stop = asks.watch((items) => {
    const next = new Set<string>()
    for (const ask of items) {
      if (!include(ask)) continue
      if (!ask.item.approval) {
        const s = watcher.find(ask.hostId, ask.sessionId)
        if (s) question(s, ask.item)
        continue
      }
      const key = JSON.stringify(ask)
      next.add(key)
      if (active.has(key)) continue
      const controller = new AbortController()
      active.set(key, controller)
      void request(ask, controller.signal).catch(() => log('Could not answer an assistant approval.'))
    }
    for (const [key, controller] of active)
      if (!next.has(key)) {
        controller.abort()
        active.delete(key)
      }
  })
  return () => {
    teams.off('teams', asks.refresh)
    stop()
    for (const c of active.values()) c.abort()
  }
}
