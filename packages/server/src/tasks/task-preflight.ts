import { localWork } from '../agents/local-work.js'
import { bindTerminal } from './task-terminal.js'
import type { CliTaskStart } from '@pitter/protocol'
import type { At } from '../callers/cli-caller.js'
import type { CliMessages } from '../callers/cli-messages.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { SavedTask } from '../storage/records.js'
import { LookupError } from '../shared/errors.js'
const noEffort = (at: At, model: string, effort: string, efforts: string[]) =>
  new LookupError(
    400,
    `${at.host}: ${model} does not accept effort ${effort}.${efforts.length ? ` Available: ${efforts.join(', ')}` : ''}`,
  )

export class TaskPreflight {
  constructor(
    private readonly hosts: HostsService,
    private readonly messages: CliMessages,
    private readonly deps: OrcaDeps,
  ) {}
  async prepare(q: CliTaskStart, place: At & { id: string }, external: boolean) {
    const original = { agent: q.agent, ...(q.model ? { model: q.model } : {}) }
    const pick = this.hosts.router?.pick(place.hostId, q.agent, q.model, external || !!q.terminal || q.pinned)
    if (pick) q = { ...q, agent: pick.agent, model: pick.model, effort: undefined }
    const terminal = await bindTerminal(this.hosts, q, place.hostId)
    if (!terminal) await this.knows(place, q.agent)
    if (q.effort) await this.offers(place, place.id, q.agent, q.model!, q.effort)
    const fresh = q.fresh && (await this.branchOff(place.hostId, place.id, q.fresh))
    return { original, pick, terminal, fresh, request: q }
  }

  /** Whether the device has that agent. Finding out after creating the worktree would leave an empty worktree behind. */
  async knows(at: At, agent: string): Promise<void> {
    const all = await (
      localWork(this.hosts, at.hostId)?.listAgents() ?? this.deps.listAgents(this.hosts.connection(at.hostId))
    ).catch((e: unknown) => {
      throw this.messages.failed(at, e, 'Could not read the agent list')
    })
    if (!all.includes(agent))
      throw new LookupError(400, `${at.host} has no such agent: ${agent}. Available: ${all.join(', ')}`)
  }

  /** The repository and branch the new worktree forks from, and the number of changes that will be left out. */
  async branchOff(
    hostId: string,
    worktreeId: string,
    q: { name: string; base?: string | undefined },
  ): Promise<NonNullable<SavedTask['fresh']>> {
    const { worktrees } = await this.hosts.worktrees(hostId)
    const from = worktrees.find((w) => w.id === worktreeId)
    if (!from) throw new LookupError(404, `No such worktree: ${worktreeId}`)
    const baseBranch = q.base ?? from.branch
    if (!baseBranch) throw new LookupError(400, 'This worktree has no branch. Set the base with --base.')
    const { git, conn } = this.hosts.gitFor(hostId)
    const left = await git.status(conn, worktreeId).then(
      (s) => new Set(s.changes.map((c) => c.path)).size,
      () => null,
    )
    return { repoId: from.repoId, name: q.name, baseBranch, left, setupSkipped: false, baseChanged: false }
  }

  /** If the list from before the new chat has the model, check the effort first. The list sometimes comes back empty, so check again after creating the chat. */
  async offers(at: At, worktreeId: string, agent: string, model: string, effort: string): Promise<void> {
    const models = await (
      localWork(this.hosts, at.hostId)?.models(agent) ??
      this.deps.agentModelCatalog(this.hosts.connection(at.hostId), agent, worktreeId)
    ).catch(() => [])
    const efforts = models.find((m) => m.id === model)?.efforts.map((e) => e.value) ?? []
    if (efforts.length && !efforts.includes(effort)) throw noEffort(at, model, effort, efforts)
  }

  /** Whether the created chat started with that effort. orca accepts unknown values without an error. If not, closes the chat and fails. */
  async checkEffort(to: At, t: SavedTask): Promise<void> {
    if (!t.effort || !t.model || localWork(this.hosts, to.hostId)) return
    const conn = this.hosts.connection(to.hostId)
    try {
      const o = await this.deps.agentOptions(conn, t.sessionId).catch((e: unknown) => {
        throw this.messages.failed(to, e, 'Could not check the effort')
      })
      const efforts = o.models.find((m) => m.id === t.model)?.efforts.map((e) => e.value) ?? []
      if (o.current.effort !== t.effort || (efforts.length && !efforts.includes(t.effort)))
        throw noEffort(to, t.model, t.effort, efforts)
    } catch (e) {
      await this.deps.closeAgentSession(conn, t.sessionId).catch(() => undefined)
      throw e
    }
  }

  async sameName(hostId: string, repoId: string, name: string): Promise<string> {
    const list = await this.hosts.worktrees(hostId).catch(() => undefined)
    if (!list)
      return 'Check with pitter worktree list whether a worktree with the same name exists, then hand it out again.'
    const found = list.worktrees.find(
      (w) => w.repoId === repoId && (w.branch === name || w.path.split(/[\\/]/).at(-1) === name),
    )
    return found
      ? `A worktree with the same name exists. Check it, then hand out the work with --worktree "${found.id}".`
      : 'There is no worktree with the same name. Hand it out as a new request without --retry.'
  }
}
