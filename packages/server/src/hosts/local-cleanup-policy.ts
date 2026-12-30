import { basename } from 'node:path'
import { stat } from 'node:fs/promises'
import { emptyChannels, type CleanupRules, type WorkflowRun } from '@pitter/protocol'
import { isolatedKey, leased, teamWorktrees } from '../storage/team-worktrees.js'
import type { Store } from '../storage/store.js'
import { isMerged, localCheck, localStatus } from '../projects/local-removal.js'
import type { LocalProjects } from '../projects/local-projects.js'

export type CleanupContext = {
  host: string
  occupied(): Promise<Set<string>>
  runs(): WorkflowRun[]
  removed(id: string): void
  failed?(): void
}
type Tree = Awaited<ReturnType<LocalProjects['checkout']>>
type Inventory = Awaited<ReturnType<LocalProjects['list']>>
type Action = 'archive' | 'delete'
const day = 86400000

function uses(run: WorkflowRun, host: string, id: string) {
  const here = (r?: { hostId?: string; worktreeId?: string }) => r?.hostId === host && r.worktreeId === id
  return here(run.space) || run.sessions?.some(here) || (run.kind === 'dag' && run.tasks.some(here))
}

function ownership(store: Store, context: CleanupContext, tree: Tree) {
  const { host } = context
  const { id, created } = tree
  if (leased(store, host, id) || teamWorktrees(store, host).has(id)) return
  if (store.notes.list().some((n) => n.hostId === host && n.worktreeId === id)) return
  const tasks = store.tasks.list().filter((t) => t.hostId === host && t.worktreeId === id)
  if (tasks.some((t) => !['done', 'retried', 'dropped', 'halted'].includes(t.state))) return
  const runs = context.runs().filter((r) => uses(r, host, id))
  if (runs.some((r) => r.status === 'running' || r.status === 'waiting')) return
  const chats = store
    .getSetting('pitter.channels.v1', emptyChannels())
    .runs.filter((r) => r.ref?.hostId === host && r.ref.worktreeId === id)
  if (chats.some((r) => r.state !== 'done')) return
  const bot = chats.find((r) => r.creation?.requestId === created?.requestId)
  return {
    worker:
      store.getSetting(isolatedKey(host, id), false) ||
      tasks.some((t) => t.fresh && t.chatClosed && t.round.requestId === created?.requestId),
    bot: !!bot,
    automation: !!bot?.flow && runs.some((r) => r.id === bot.flow?.runId && r.status === 'done'),
    latest: Math.max(0, ...runs.map((r) => r.endedAt ?? r.startedAt), ...tasks.map((t) => t.updatedAt)),
  }
}

function choose(
  rules: CleanupRules,
  owner: NonNullable<ReturnType<typeof ownership>>,
  changed: boolean,
  idle: number,
): Action | undefined {
  if (rules.merged.enabled && changed) return 'delete'
  if (rules.unchanged.enabled && !changed && idle >= rules.unchanged.afterDays) return 'delete'
  if (rules.botWorkspaces?.enabled && owner.bot && (changed || idle >= 7)) return 'delete'
  if (rules.automationRuns.enabled && owner.automation) return 'delete'
  if (rules.orchestrationWorkers.enabled && owner.worker) return 'delete'
  if (rules.inactive.enabled && idle >= rules.inactive.afterDays) return rules.inactive.action
}

function managed(w: Tree, main: Tree | undefined) {
  if (!main || !w.created || !w.initialHead || !w.lastActive || w.isMain || w.pinned || w.locked) return false
  return (
    w.created.repoId === w.repoId &&
    w.created.name === w.branch &&
    w.created.baseBranch === main.branch &&
    w.branch !== main.branch &&
    !/^(main|master|trunk|develop|development|production|stable|release)(\/|$)/i.test(w.branch) &&
    basename(w.path) === 'pitter-' + w.created.requestId
  )
}

export async function inspectCleanup(
  store: Store,
  projects: LocalProjects,
  context: CleanupContext,
  inventory: Inventory,
  w: Tree,
  rules: CleanupRules,
) {
  const main = inventory.worktrees.find((t) => t.repoId === w.repoId && t.isMain)
  if (!main || !managed(w, main) || !w.lastActive || !projects.eligible(w.id, w.lastActive)) return
  if (projects.preferences(w.repoId).worktreeBaseRef === w.branch) return
  const owner = ownership(store, context, w)
  if (!owner || (await context.occupied()).has(w.id)) return
  const last = Math.max(w.lastActive, owner.latest, (await stat(w.path)).mtimeMs)
  const action = choose(rules, owner, w.head !== w.initialHead, (Date.now() - last) / day)
  if (!action || !(await isMerged(main.path, w.head, main.branch))) return
  const { safe, tree, check } = await localCheck(projects, w.id, false)
  if (!safe || tree.head !== w.head || tree.branch !== w.branch) return
  return { action, token: check.token, main: main.path, last }
}

export async function stillIdle(store: Store, projects: LocalProjects, context: CleanupContext, w: Tree, last: number) {
  if ((await context.occupied()).has(w.id) || !w.created) return false
  const tree = await projects.checkout(w.id)
  if (tree.head !== w.head || tree.branch !== w.branch || tree.isMain || tree.locked || tree.pinned) return false
  if (!(await isMerged(w.path, w.head, w.created.baseBranch)) || (await localStatus(w.path))) return false
  const owner = ownership(store, context, w)
  return (
    !!owner &&
    owner.latest <= last &&
    !!w.lastActive &&
    projects.eligible(w.id, w.lastActive) &&
    projects.preferences(w.repoId).worktreeBaseRef !== w.branch
  )
}
