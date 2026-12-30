import { requireLocalWork } from '../agents/local-work.js'
import type { CliTaskStart } from '@pitter/protocol'
import type { At } from '../callers/cli-caller.js'
import type { CliMessages } from '../callers/cli-messages.js'
import type { HostsService } from '../hosts/hosts-service.js'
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
  ) {}
  async prepare(q: CliTaskStart, place: At & { id: string }, external: boolean) {
    const original = { agent: q.agent, ...(q.model ? { model: q.model } : {}) }
    const pick = this.hosts.router?.pick(place.hostId, q.agent, q.model, external || !!q.terminal || q.pinned)
    if (pick) q = { ...q, agent: pick.agent, model: pick.model, effort: undefined }
    await this.knows(place, q.agent)
    if (q.effort) await this.offers(place, q.agent, q.model!, q.effort)
    const fresh = q.fresh && (await this.branchOff(place.hostId, place.id, q.fresh))
    return { original, pick, fresh, request: q }
  }

  /** Whether the device has that agent. Finding out after creating the worktree would leave an empty worktree behind. */
  async knows(at: At, agent: string): Promise<void> {
    const all = await requireLocalWork(this.hosts, at.hostId)
      .listAgents()
      .catch((e: unknown) => {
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
    const { git } = this.hosts.gitFor(hostId)
    const left = await git.status(worktreeId).then(
      (s) => new Set(s.changes.map((c) => c.path)).size,
      () => null,
    )
    return { repoId: from.repoId, name: q.name, baseBranch, left, setupSkipped: false, baseChanged: false }
  }

  async offers(at: At, agent: string, model: string, effort: string): Promise<void> {
    const models = await requireLocalWork(this.hosts, at.hostId)
      .models(agent)
      .catch(() => [])
    const efforts = models.find((m) => m.id === model)?.efforts.map((e) => e.value) ?? []
    if (efforts.length && !efforts.includes(effort)) throw noEffort(at, model, effort, efforts)
  }
}
