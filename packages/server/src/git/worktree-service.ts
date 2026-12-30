import { localCheck, mergedLocal, isMerged } from '../projects/local-removal.js'
import { projectGit, type LocalProjects } from '../projects/local-projects.js'
import { isolatedKey, leased, reserveRemoval, teamWorktrees } from '../storage/team-worktrees.js'
import {
  type BaseRefs,
  type CreatedWorktree,
  type CreateWorktree,
  type RemovalCheck,
  type RemovedWorktree,
  type RemoveWorktree,
  type TidyCandidate,
} from '@pitter/protocol'
import { TidyResources, type TidyHosts } from './tidy-resources.js'
import type { NotesService } from './notes.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { RemovedBranch } from './removed-branches.js'

export class WorktreeRefused extends Error {
  constructor(
    readonly code: 'not_found' | 'bad_request',
    message: string,
  ) {
    super(message)
  }
}
/** The state changed after it was reviewed. Nothing was deleted. */
export class WorktreeChanged extends Error {
  constructor(readonly check: RemovalCheck) {
    super('The worktree changed after it was reviewed.')
  }
}

/** Creates and deletes worktrees from the screen. */
export class WorktreeService {
  constructor(
    private readonly hosts: TidyHosts & Pick<HostsService, 'localProjects' | 'repoOf' | 'moveCard'>,
    private readonly notes: Pick<NotesService, 'dropWorktree'>,
    recordBranch: (b: RemovedBranch) => Promise<void> = async () => undefined,
    private readonly store?: Pick<import('../storage/store.js').Store, 'getSetting' | 'setSetting'>,
    private readonly runs: () => import('@pitter/protocol').WorkflowRun[] = () => [],
  ) {
    this.resources = new TidyResources(hosts, recordBranch, Date.now, undefined, store)
  }
  isLocalProject(id: string) {
    return !!this.hosts.localProjects(id)
  }
  readonly resources: TidyResources
  private projects(hostId: string) {
    const local = this.hosts.localProjects(hostId)
    if (!local) throw new WorktreeRefused('not_found', 'Open the project on this computer and try again.')
    return local
  }
  async refs(hostId: string, repoId: string, query: string): Promise<BaseRefs> {
    return this.projects(hostId).refs(repoId, query)
  }
  async create(hostId: string, a: CreateWorktree): Promise<CreatedWorktree> {
    const local = this.projects(hostId)
    return local.create(a, local.hooks.approved(a))
  }

  async move(hostId: string, input: import('@pitter/protocol').WorktreeMove) {
    if (!(await this.hosts.repoOf(hostId, input.worktree)))
      throw new WorktreeRefused('not_found', 'This worktree is not in the list.')
    return this.hosts.moveCard(hostId, input)
  }

  async pin(hostId: string, worktree: string, pinned: boolean) {
    if (!(await this.hosts.repoOf(hostId, worktree)))
      throw new WorktreeRefused('not_found', 'This worktree is not in the list.')
    this.projects(hostId).pin(worktree, pinned)
    return { pinned }
  }

  async merged(hostId: string): Promise<TidyCandidate[]> {
    const candidates = await mergedLocal(this.projects(hostId))
    const terminals = await this.liveLocalTerminals(hostId)
    return candidates.filter(
      (w) => !this.busy(hostId, w.worktreeId) && !terminals.some((s) => s.worktreeId === w.worktreeId),
    )
  }

  private async liveLocalTerminals(hostId: string) {
    try {
      return ((await this.hosts.localTerminals?.(hostId)) ?? []).filter((s) => s.alive)
    } catch {
      throw new WorktreeRefused(
        'bad_request',
        'Could not confirm the folder is idle. Check for running servers and terminals before trying again.',
      )
    }
  }

  private async reviewLocal(local: LocalProjects, hostId: string, id: string, removing = false) {
    const terminals = (await this.liveLocalTerminals(hostId)).filter((s) => s.worktreeId === id).length
    if (removing && terminals)
      throw new WorktreeRefused('bad_request', 'Close the terminal using this folder before removing it.')
    const result = await localCheck(local, id, this.busy(hostId, id), terminals)
    if (removing && result.occupied)
      throw new WorktreeRefused(
        'bad_request',
        'Could not confirm the folder is idle. Check for running servers and terminals before trying again.',
      )
    return result
  }

  async checkRemoval(hostId: string, id: string) {
    return (await this.reviewLocal(this.projects(hostId), hostId, id)).check
  }
  async sweepReady(hostId: string, id: string, head?: string) {
    const result = await this.reviewLocal(this.projects(hostId), hostId, id)
    return result.safe && (!head || head === result.tree.head)
  }

  async remove(hostId: string, a: RemoveWorktree, sweep?: { head?: string }): Promise<RemovedWorktree> {
    const release = this.store && reserveRemoval(this.store, hostId, a.worktree)
    if (this.store && !release)
      throw new WorktreeRefused('bad_request', 'A team run or another removal is using this worktree.')
    try {
      const key = isolatedKey(hostId, a.worktree)
      const isolated = this.store?.getSetting<boolean>(key, false)
      // Tidy and sweep both request verified merged removal. Manual deletion does not.
      if (isolated && (!a.merged || a.force || !a.deleteBranch))
        throw new WorktreeRefused('bad_request', 'Use sweep or tidy for isolated team worktrees.')
      const result = await this.removeLocal(this.projects(hostId), hostId, a, sweep ?? (isolated ? {} : undefined))
      if (isolated && result.state === 'removed') this.store?.setSetting(key, false)
      return result
    } finally {
      release?.()
    }
  }

  private busy(hostId: string, id: string) {
    return (
      leased(this.store, hostId, id) ||
      teamWorktrees(this.store, hostId).has(id) ||
      this.runs().some(
        (r) => r.space?.hostId === hostId && r.space.worktreeId === id && ['running', 'waiting'].includes(r.status),
      )
    )
  }

  private async removeLocal(
    local: LocalProjects,
    hostId: string,
    a: RemoveWorktree,
    sweep?: { head?: string },
  ): Promise<RemovedWorktree> {
    const { tree, check, safe } = await this.reviewLocal(local, hostId, a.worktree, true)
    if (!safe || !tree.created || check.token !== a.token || a.force || (sweep?.head && sweep.head !== tree.head))
      throw new WorktreeChanged(check)
    const repo = await local.repository(tree.repoId)
    if (
      repo.path === tree.path ||
      ((a.merged || sweep) && !(await isMerged(repo.path, tree.head, tree.created.baseBranch)))
    )
      throw new WorktreeChanged(check)
    const latest = await this.reviewLocal(local, hostId, a.worktree, true)
    if (!latest.safe || latest.check.token !== a.token) throw new WorktreeChanged(latest.check)
    await projectGit(repo.path, 'worktree', 'remove', '--', tree.path)
    if (a.merged || sweep)
      this.resources.remember({ hostId, repoId: tree.repoId, branch: tree.branch, head: tree.head })
    local.forget(tree.id)
    this.notes.dropWorktree(hostId, tree.id)
    this.hosts.moveCard(hostId, { worktree: tree.id, status: null })
    return { state: 'removed', branch: 'kept', scriptSkipped: true }
  }
}
