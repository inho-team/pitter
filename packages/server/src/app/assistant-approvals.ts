import { resolveBotRoot } from '../channels/bot-home.js'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { missingGitTarget, missingWorktree } from '../shared/http.js'
import { createHash } from 'node:crypto'
import type { PendingAsk, ApprovalRequest } from '@pitter/protocol'
import type { WsOptions } from './ws-options.js'
import { Approvals } from '../shared/approvals.js'
import { AskWatcher } from '../agents/asks.js'

type Services = Pick<WsOptions, 'hosts' | 'agents' | 'watcher' | 'teams' | 'log'>

// A managed bot home is not a Git checkout. Bind its current directory identity
// and file revisions to the grant, without following links or reading file contents.
async function botSnapshot(dir: string, id: string) {
  const root = await resolveBotRoot(dir, id)
  const hash = createHash('sha256')
  let remaining = 4096
  async function visit(path: string, depth: number) {
    if (--remaining < 0 || depth > 32) throw new Error('Incomplete folder snapshot')
    const before = await lstat(path, { bigint: true })
    if (!before.isDirectory() && !before.isFile()) throw new Error('Unsupported folder entry')
    hash.update(
      JSON.stringify([
        path,
        String(before.dev),
        String(before.ino),
        String(before.size),
        String(before.ctimeNs),
        String(before.mtimeNs),
      ]),
    )
    if (!before.isDirectory()) return
    for (const name of (await readdir(path)).sort()) await visit(join(path, name), depth + 1)
    const after = await lstat(path, { bigint: true })
    if (after.dev !== before.dev || after.ino !== before.ino || after.ctimeNs !== before.ctimeNs)
      throw new Error('Folder changed')
  }
  await visit(root, 0)
  if ((await resolveBotRoot(dir, id)) !== root) throw new Error('Folder changed')
  return hash.digest('hex')
}

export function approvalService(
  { hosts, botsDir }: Pick<Services, 'hosts'> & { botsDir?: string },
  notify: (id: string, quick: boolean, session?: ApprovalRequest['session']) => void,
) {
  return new Approvals(notify, async ({ hostId, worktreeId }) => {
    if (worktreeId.startsWith('bot::')) {
      if (!botsDir || !hosts.localProjects(hostId)) throw new Error('Folder unavailable')
      return botSnapshot(botsDir, worktreeId)
    }
    const { git } = hosts.gitFor(hostId)
    const status = await git.status(worktreeId).catch((e: unknown) => {
      if (missingGitTarget(e)) throw new Error(missingWorktree.message)
      throw e
    })
    if (status.incomplete) throw new Error('Incomplete workspace snapshot')
    const hash = createHash('sha256').update(JSON.stringify(status))
    for (const change of status.changes) {
      const diff = await git.diff(worktreeId, change.path, change.area === 'staged')
      if (diff.kind !== 'text') throw new Error('Incomplete diff')
      hash.update(JSON.stringify(diff))
    }
    return hash.digest('hex')
  })
}

export function watchAssistant(
  { hosts, agents, watcher, teams, log }: Services,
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
            inspect: () => {
              const latest = hosts.localSessions?.snapshot(hostId, sessionId)
              const pending = latest?.items.find((i) => i.id === item.id)
              if (
                !include(session) ||
                !latest?.working ||
                latest.stopping ||
                pending?.revision !== item.revision ||
                pending.historical ||
                pending.approval?.state !== 'pending' ||
                JSON.stringify(pending.approval) !== JSON.stringify(card)
              )
                throw new Error('Approval unavailable')
              return pending.approval
            },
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
