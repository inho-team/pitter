import { ProjectDefaults, ProjectScope, channelAccessModes, type Member, type Team } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

type Catalog = {
  repos: { id: string; hidden: boolean }[]
  worktrees: { id: string; repoId: string }[]
}
type Directory = { teams: Pick<Team, 'id' | 'memberIds'>[]; members: Pick<Member, 'id' | 'engine'>[] }
const key = ({ hostId, projectId }: ProjectScope) => 'projectDefaults.v1.' + JSON.stringify([hostId, projectId])

// Internal storage only. Registration, user approval and worker permissions stay with the caller.
export class ProjectDefaultsStore {
  constructor(
    private readonly store: Pick<Store, 'getSetting' | 'setSetting'>,
    private readonly hosts: { worktrees(hostId: string): Promise<Catalog> },
    private readonly directory: () => Directory,
  ) {}

  async read(target: ProjectScope) {
    return (await this.load(target)).defaults
  }

  async load(target: ProjectScope) {
    const scope = ProjectScope.parse(target)
    const catalog = await this.hosts.worktrees(scope.hostId)
    const defaults = ProjectDefaults.parse(this.store.getSetting(key(scope), {}))
    this.validate(scope, defaults, catalog)
    return { defaults, catalog }
  }

  async replace(target: ProjectScope, input: ProjectDefaults, expected?: ProjectDefaults, signal?: AbortSignal) {
    const scope = ProjectScope.parse(target)
    const defaults = ProjectDefaults.parse(input)
    const catalog = await this.hosts.worktrees(scope.hostId)
    this.validate(scope, defaults, catalog)
    if (
      signal?.aborted ||
      (expected &&
        JSON.stringify(ProjectDefaults.parse(this.store.getSetting(key(scope), {}))) !== JSON.stringify(expected))
    )
      throw new Error('Reload the project defaults.')
    this.store.setSetting(key(scope), defaults)
  }

  private validate(scope: ProjectScope, defaults: ProjectDefaults, catalog: Catalog) {
    const { projectId } = scope
    const { teamId, leadId, worktreeId, access } = defaults
    if (
      !catalog.repos.some((repo) => repo.id === projectId && !repo.hidden) ||
      !catalog.worktrees.some((tree) => tree.repoId === projectId && (!worktreeId || tree.id === worktreeId))
    )
      throw new Error('Choose an available project folder.')
    const { teams, members } = this.directory()
    const team = teams.find((t) => t.id === teamId)
    const lead = members.find((m) => m.id === leadId)
    if ((teamId && !team) || (leadId && (!lead || (team && !team.memberIds.includes(leadId)))))
      throw new Error('Choose an available team and bot.')
    const engine = defaults.engine ?? lead?.engine
    if (engine && access && !channelAccessModes[engine].includes(access))
      throw new Error('Choose a supported permission level.')
  }
}
