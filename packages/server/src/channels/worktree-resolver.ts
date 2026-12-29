import {
  ChannelError,
  type ChannelRef,
  type ChannelRun,
  type ChannelSnapshot,
  type Workflow,
  type Team,
} from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { randomUUID } from 'node:crypto'

export type Inventory = {
  hosts: Pick<HostsService, 'summaries' | 'worktrees' | 'connection'> & Partial<Pick<HostsService, 'localProjects'>>
  base: OrcaDeps['defaultBaseRef']
  create: OrcaDeps['createWorktree']
}

export function preferences(o: { teams: () => Team[] }, data: ChannelSnapshot, r: ChannelRun, w?: Workflow) {
  const msg = data.messages.find((m) => m.id === r.messageId)
  const thread = new Set(
    data.messages.filter((m) => m.roomId === msg?.roomId && m.threadId === msg?.threadId).map((m) => m.id),
  )
  const previous = data.runs.findLast((x) => x !== r && x.memberId === r.memberId && thread.has(x.messageId) && x.ref)
  const teams = o
    .teams()
    .filter((t) => (w?.scope === 'team' ? t.id === w.ownerId : t.memberIds.includes(r.memberId) && t.defaultSpace))
  return [r.ref, previous?.ref, teams.length === 1 ? teams[0]?.defaultSpace : undefined].filter(
    (ref): ref is ChannelRef => !!ref,
  )
}

const missing = () => new ChannelError('Choose a project folder.')
// A missing default can only be skipped when the host returned a complete inventory.
async function existingDefault(hosts: Inventory['hosts'], defaults: ChannelRef[]) {
  const lists = new Map<string, Awaited<ReturnType<typeof hosts.worktrees>>>()
  for (const ref of defaults) {
    const list =
      lists.get(ref.hostId) ??
      (await hosts.worktrees(ref.hostId).catch(() => {
        throw missing()
      }))
    lists.set(ref.hostId, list)
    const tree = list.worktrees.find((x) => x.id === ref.worktreeId)
    if (tree && list.repos.some((repo) => repo.id === tree.repoId && !repo.hidden)) return ref
    if (list.truncated) throw missing()
  }
  throw missing()
}

export async function resolveWorktree(
  inventory: Inventory,
  run: ChannelRun,
  selection: ChannelRef | ChannelRef[] | undefined,
  fresh: boolean,
  save: () => void,
): Promise<ChannelRef> {
  // Explicit choices are binding. Only implicit defaults may fall through a confirmed removal.
  if (Array.isArray(selection) && selection.length && !fresh && !run.creation)
    return existingDefault(inventory.hosts, selection)
  const source = Array.isArray(selection) ? selection[0] : selection
  return resolveSource(inventory, run, source, fresh, save)
}

async function resolveSource(
  inventory: Inventory,
  run: ChannelRun,
  source: ChannelRef | undefined,
  fresh: boolean,
  save: () => void,
) {
  const { hosts } = inventory
  const hostId = source?.hostId ?? singleHost(hosts)
  if (!hostId) throw missing()
  const { repos, worktrees, truncated } = await hosts.worktrees(hostId).catch(() => {
    throw missing()
  })
  const from = worktrees.find(
    (x) => x.id === source?.worktreeId && repos.some((repo) => repo.id === x.repoId && !repo.hidden),
  )
  if (source && !from) throw missing()
  if (source && !fresh) return source
  const candidates = repos.filter((x) => !x.folderOnly && !x.hidden && (!from || x.id === from.repoId))
  const repo = candidates[0]
  if (!repo || candidates.length !== 1 || truncated) throw missing()
  const baseBranch = repo.worktreeBaseRef || (await defaultBranch(inventory, hostId, repo.id))
  if (!baseBranch) throw missing()
  const root = 'chat-' + run.id.replace(/[^a-z0-9-]/gi, '').slice(0, 8) + '-' + new Date().toISOString().slice(0, 10)
  let name = root
  for (
    let i = 2;
    worktrees.some((x) => x.repoId === repo.id && (x.branch === name || x.path.split(/[\\/]/).at(-1) === name));
    i++
  )
    name = root + '-' + i
  const replay = !!run.creation
  const request = (run.creation ??= { hostId, repoId: repo.id, baseBranch, name, requestId: randomUUID() })
  if (request.hostId !== hostId || request.repoId !== repo.id) throw missing()
  save()
  const { repoId, name: branch, baseBranch: base, requestId } = request
  const args = { repoId, name: branch, baseBranch: base, requestId, setup: 'skip' as const, replay }
  const made = await createBranch(inventory, hostId, args)
  if (made.baseChanged) throw missing()
  return { hostId, worktreeId: 'worktreeId' in made ? made.worktreeId : made.id }
}

function singleHost(hosts: Inventory['hosts']) {
  const connected = hosts.summaries().filter((h) => h.state === 'connected')
  return connected.length === 1 ? connected[0]?.id : undefined
}

async function defaultBranch({ hosts, base }: Inventory, hostId: string, repoId: string) {
  if (hosts.localProjects?.(hostId)) return null
  return base(hosts.connection(hostId), repoId).catch(() => null)
}

async function createBranch({ hosts, create }: Inventory, hostId: string, args: Parameters<Inventory['create']>[1]) {
  const local = hosts.localProjects?.(hostId)
  return (local ? local.create(args) : create(hosts.connection(hostId), args)).catch(() => {
    throw new ChannelError(
      'Could not confirm whether the new folder was created. Check the project folders before trying again.',
    )
  })
}
