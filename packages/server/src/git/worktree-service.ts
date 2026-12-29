import { localCheck, mergedLocal, isMerged } from '../projects/local-removal.js'
import { projectGit, type LocalProjects } from '../projects/local-projects.js'
import { isolatedKey, leased, reserveRemoval, teamWorktrees } from '../storage/team-worktrees.js'
import {
  needsForce,
  type BaseRefs,
  type CreatedWorktree,
  type CreateWorktree,
  type RemovalCheck,
  type RemovedWorktree,
  type RemoveWorktree,
  type MachinePort,
  type TidyCandidate,
  type TreeWorktree,
} from '@pitter/protocol'
import { TidyResources } from './tidy-resources.js'
import { settled } from '../shared/errors.js'
import { hashContents, sha256 } from '../projects/git-contents.js'
import { isDaemonTerminal } from '../hosts/daemon-links.js'
import type { NotesService } from './notes.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { RemovedBranch } from './removed-branches.js'
import type { Terminals } from '../terminals/terminals.js'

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
    private readonly hosts: HostsService,
    private readonly deps: OrcaDeps,
    private readonly terminals: Pick<Terminals, 'close'>,
    private readonly notes: Pick<NotesService, 'dropWorktree'>,
    private readonly recordBranch: (b: RemovedBranch) => Promise<void> = async () => undefined,
    private readonly store?: Pick<import('../storage/store.js').Store, 'getSetting' | 'setSetting'>,
    private readonly runs: () => import('@pitter/protocol').WorkflowRun[] = () => [],
  ) {
    this.resources = new TidyResources(hosts, deps, recordBranch, Date.now, undefined, store)
  }
  isLocalProject(id: string) {
    return !!this.hosts.localProjects?.(id)
  }
  readonly resources: TidyResources
  async refs(hostId: string, repoId: string, query: string): Promise<BaseRefs> {
    const local = this.hosts.localProjects?.(hostId)
    if (local) return local.refs(repoId, query)
    const conn = this.hosts.connection(hostId)
    const [defaultRef, refs, repos] = await Promise.all([
      this.deps.defaultBaseRef(conn, repoId),
      this.deps.searchBaseRefs(conn, repoId, query),
      query === '' ? this.deps.listRepos(conn) : [],
    ])
    const repo = repos.find((r) => r.id === repoId)
    const projectRef = repo?.worktreeBaseRef
    return {
      defaultRef,
      refs,
      ...(repo?.setupPolicy ? { setupPolicy: repo.setupPolicy } : {}),
      ...(projectRef ? { projectRef } : {}),
    }
  }

  async create(hostId: string, a: CreateWorktree): Promise<CreatedWorktree> {
    const local = this.hosts.localProjects?.(hostId)
    if (local) return local.create(a, local.hooks.approved(a))
    const { replay = false, ...rest } = a
    if (!replay && a.setup && a.setup !== 'skip') {
      const preview = await this.deps.projectPreferences
        .setupPreview(this.hosts.connection(hostId), { id: a.repoId, baseBranch: a.baseBranch })
        .catch(() => null)
      if (
        !preview?.command ||
        preview.revision !== a.setup.revision ||
        preview.approvedSetupHash !== a.setup.approvedSetupHash
      )
        throw new WorktreeRefused(
          'bad_request',
          'The setup commands changed or could not be checked. Review them again.',
        )
    }
    const w = await this.deps.createWorktree(this.hosts.connection(hostId), { ...rest, replay }).catch((e: unknown) => {
      throw settled('worktree.create', e)
    })
    this.hosts.emit('tree', hostId)
    return { worktreeId: w.id, branch: w.branch, setupSkipped: w.setupSkipped, baseChanged: w.baseChanged }
  }

  async move(hostId: string, input: import('@pitter/protocol').WorktreeMove) {
    if (!(await this.hosts.repoOf(hostId, input.worktree)))
      throw new WorktreeRefused('not_found', 'This worktree is not in the list.')
    return this.hosts.moveCard(hostId, input)
  }

  async pin(hostId: string, worktree: string, pinned: boolean) {
    if (!(await this.hosts.repoOf(hostId, worktree)))
      throw new WorktreeRefused('not_found', 'This worktree is not in the list.')
    const local = this.hosts.localProjects?.(hostId)
    if (local) {
      local.pin(worktree, pinned)
      return { pinned }
    }
    await this.deps.pinWorktree(this.hosts.connection(hostId), worktree, pinned)
    this.hosts.emit('tree', hostId)
    return { pinned }
  }

  /** Worktrees that are merged and can be cleaned up. Gives only those in the screen's list. */
  async merged(hostId: string): Promise<TidyCandidate[]> {
    const local = this.hosts.localProjects?.(hostId)
    if (local) {
      const candidates = await mergedLocal(local)
      const terminals = await this.liveLocalTerminals(hostId)
      return candidates.filter(
        (w) => !this.busy(hostId, w.worktreeId) && !terminals.some((s) => s.worktreeId === w.worktreeId),
      )
    }
    const [found, tree] = await Promise.all([
      this.deps.mergedWorktrees(this.hosts.connection(hostId)),
      this.hosts.tree(hostId),
    ])
    const known = new Set(tree.flatMap((r) => r.worktrees.filter((w) => !w.isMain).map((w) => w.id)))
    const held = teamWorktrees(this.store, hostId)
    for (const run of this.runs())
      if (run.space?.hostId === hostId && ['running', 'waiting'].includes(run.status)) held.add(run.space.worktreeId)
    const candidates = found.filter(
      (w) => known.has(w.worktreeId) && !held.has(w.worktreeId) && !leased(this.store, hostId, w.worktreeId),
    )
    if (this.hosts.summaries().some((h) => h.id === hostId && h.isLocal)) {
      for (const w of candidates) {
        const repo = tree.find((r) => r.worktrees.some((x) => x.id === w.worktreeId && !x.pinned))
        if (!repo) continue
        const status = await this.deps.git.status(this.hosts.connection(hostId), w.worktreeId).catch(() => null)
        if (status?.head && status.branch === w.branch && !status.changes.length && !status.incomplete)
          this.resources.remember({ hostId, repoId: repo.id, branch: w.branch, head: status.head })
      }
    }
    return candidates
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

  async checkRemoval(hostId: string, worktreeId: string): Promise<RemovalCheck> {
    const local = this.hosts.localProjects?.(hostId)
    if (local) return (await this.reviewLocal(local, hostId, worktreeId)).check
    return (await this.check(hostId, await this.removable(hostId, worktreeId))).check
  }

  async sweepReady(hostId: string, id: string, head?: string) {
    const local = this.hosts.localProjects?.(hostId)
    if (local) {
      const result = await this.reviewLocal(local, hostId, id)
      return result.safe && (!head || head === result.tree.head)
    }
    const wt = await this.removable(hostId, id)
    const { safe, head: actual } = await this.check(hostId, wt)
    return safe && (!head || actual === head)
  }

  /** Deletes only when the reviewed state (token) equals the current one. */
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
      const result = await this.removeReserved(hostId, a, sweep ?? (isolated ? {} : undefined))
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
    local.forget(tree.id)
    this.notes.dropWorktree(hostId, tree.id)
    this.hosts.moveCard(hostId, { worktree: tree.id, status: null })
    return { state: 'removed', branch: 'kept', scriptSkipped: true }
  }

  private async removeReserved(hostId: string, a: RemoveWorktree, sweep?: { head?: string }): Promise<RemovedWorktree> {
    const local = this.hosts.localProjects?.(hostId)
    if (local) return this.removeLocal(local, hostId, a, sweep)
    const wt = await this.removable(hostId, a.worktree)
    const { check, head, safe } = await this.check(hostId, wt)
    if (sweep && (!safe || (sweep.head && sweep.head !== head) || a.force || !a.merged))
      throw new WorktreeChanged(check)
    if (check.token !== a.token) throw new WorktreeChanged(check)
    if (a.merged) await this.confirmMerged(hostId, wt, check, head)
    if (needsForce(check, a.deleteBranch, a.merged) && !a.force)
      throw new WorktreeRefused('bad_request', 'Something would be lost, so confirmation is required.')
    // The commit cannot be known after deletion, so write it down first. If it cannot be written, do not delete.
    if (a.deleteBranch && check.branch !== null && head)
      await this.recordBranch({ hostId, repoId: await this.repoOf(hostId, wt.id), branch: check.branch, head })
    const portsLeft = await this.stopServers(hostId, wt.id)
    // orca does not know daemon terminals. Left open, they lock the folder on Windows.
    await Promise.all(wt.terminals.filter((x) => isDaemonTerminal(x.id)).map((x) => this.terminals.close(hostId, x.id)))
    // orca does not block on files that exist only in the folder. If only those were confirmed, leave out force so orca checks for changes once more.
    const risky = needsForce(
      { ...check, localOnly: { count: 0, samples: [], complete: true } },
      a.deleteBranch,
      a.merged,
    )
    try {
      const removed = await this.deps.removeWorktree(this.hosts.connection(hostId), {
        worktreeId: wt.id,
        deleteBranch: a.deleteBranch,
        force: a.force && risky,
      })
      // A worktree created again in the same folder has the same id.
      this.notes.dropWorktree(hostId, wt.id)
      this.hosts.moveCard?.(hostId, { worktree: wt.id, status: null })
      return portsLeft.length ? { ...removed, portsLeft } : removed
    } catch (e) {
      throw settled('worktree.rm', e)
    } finally {
      this.hosts.emit('tree', hostId)
    }
  }

  private async confirmMerged(hostId: string, wt: TreeWorktree, check: RemovalCheck, head: string | null) {
    if (check.changes > 0 || !check.complete || check.branch === null)
      throw new WorktreeRefused(
        'bad_request',
        'Not cleaned up, because there are uncommitted changes or the state could not be checked.',
      )
    if (!head || !check.branch || wt.pinned) throw new WorktreeChanged(check)
    const merged = await this.deps.mergedWorktrees(this.hosts.connection(hostId))
    if (!merged.some((w) => w.worktreeId === wt.id && w.branch === check.branch)) throw new WorktreeChanged(check)
    this.resources.remember({ hostId, repoId: await this.repoOf(hostId, wt.id), branch: check.branch, head })
  }

  /** Servers running from that folder. null if the ports could not be read. */
  private async servers(hostId: string, worktreeId: string): Promise<MachinePort[] | null> {
    const r = await this.deps.machine.ports(this.hosts.connection(hostId)).catch(() => null)
    if (!r || r.unavailable) return null
    return r.ports.filter((p) => p.kind === 'workspace' && p.owner?.worktreeId === worktreeId)
  }

  /** First ends servers that would be left running after the folder is deleted. orca checks the owner again right before ending them. Returns the ports it could not end. */
  private async stopServers(hostId: string, worktreeId: string): Promise<number[]> {
    const conn = this.hosts.connection(hostId)
    const stopped = new Set<number>()
    const left: number[] = []
    for (const p of (await this.servers(hostId, worktreeId)) ?? []) {
      // One process may open several ports.
      if (p.pid !== undefined && stopped.has(p.pid)) continue
      const r =
        p.pid === undefined
          ? null
          : await this.deps.machine.stopPort(conn, { pid: p.pid, port: p.port }).catch(() => null)
      if (r?.state === 'stopped') stopped.add(p.pid!)
      else left.push(p.port)
    }
    return left
  }

  private async repoOf(hostId: string, worktreeId: string): Promise<string> {
    const repo = (await this.hosts.tree(hostId)).find((r) => r.worktrees.some((w) => w.id === worktreeId))
    return repo?.id ?? ''
  }

  /** Only worktrees that are in the list and are not the main worktree can be deleted. */
  private async removable(hostId: string, worktreeId: string): Promise<TreeWorktree> {
    const repos = (await this.hosts.tree(hostId)).filter((r) => r.kind !== 'krill')
    const wt = repos.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId)
    if (!wt) throw new WorktreeRefused('not_found', 'This worktree is not in the list.')
    if (wt.isMain) throw new WorktreeRefused('bad_request', "The repository's main worktree cannot be deleted.")
    return wt
  }

  private async check(
    hostId: string,
    wt: TreeWorktree,
  ): Promise<{ check: RemovalCheck; head: string | null; safe: boolean }> {
    const conn = this.hosts.connection(hostId)
    const [status, local, open, servers] = await Promise.all([
      this.deps.git.status(conn, wt.id),
      this.deps.atRiskFiles(conn, wt.id).catch(() => null),
      this.hosts.openAgents(hostId),
      this.servers(hostId, wt.id),
    ])
    const contents = await hashContents(this.deps.git, conn, wt.id, status.changes)
    const sessions = open.agents.filter((s) => s.worktreeId === wt.id && s.kind === 'chat')
    const terminals = wt.terminals.filter((x) => !x.ended)
    const seen = [
      status.head,
      status.branch,
      status.operation,
      status.changes.map((c, i) => JSON.stringify([c.path, c.status, c.area, contents[i]])).sort(),
      local && [...local.paths].sort(),
      sessions.map((s) => s.sessionId).sort(),
      terminals.map((x) => x.id).sort(),
    ]
    const check: RemovalCheck = {
      name: wt.displayName,
      branch: status.branch,
      changes: status.changes.length,
      unpushed: status.hasUpstream ? status.ahead : null,
      localOnly: local && { count: local.count, samples: local.samples, complete: local.complete },
      complete: !status.incomplete,
      sessions: sessions.length,
      terminals: terminals.length,
      ...(servers ? { servers: servers.length } : {}),
      token: sha256(JSON.stringify(seen)),
    }
    const safe =
      !!status.head &&
      !wt.pinned &&
      !terminals.length &&
      !open.truncated &&
      !open.agents.some((s) => s.worktreeId === wt.id && s.status !== 'idle') &&
      ['unknown', 'none'].includes(status.operation) &&
      !!status.branch &&
      !needsForce(check, true, true)
    return { check, head: status.head ?? null, safe }
  }
}
