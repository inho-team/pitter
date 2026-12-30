import type { Store } from '../storage/store.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TidyResource, type MachinePort } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { RemovedBranch } from './removed-branches.js'

export type TidyHosts = Pick<HostsService, 'worktrees' | 'tree' | 'summaries'> & {
  openAgents(host: string): Promise<{ agents: { worktreeId: string }[]; truncated: boolean }>
  localTerminals?(host: string): Promise<{ worktreeId?: string; alive: boolean; recoveryError?: string }[]>
  machineFor(host: string): {
    machine: {
      ports(): Promise<{ ports: MachinePort[]; unavailable?: string }>
      stopPort(target: { pid: number; port: number }): Promise<{ state: string }>
    }
  }
}

type Settings = Pick<Store, 'getSetting' | 'setSetting'>
const key = 'tidy.mergedBranches'
const identity = (row: RemovedBranch) => JSON.stringify([row.hostId, row.repoId, row.branch])
const git = async (cwd: string, ...args: string[]) => {
  const { stdout } = await promisify(execFile)('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    timeout: 10000,
  })
  return stdout
}
type Branch = Extract<TidyResource, { kind: 'branch' }>
export async function unused(cwd: string, b: Branch, run = git) {
  if (!TidyResource.safeParse(b).success || ['main', 'master', 'develop', 'trunk', 'HEAD'].includes(b.branch))
    return false
  const ref = 'refs/heads/' + b.branch
  const lines = await run(cwd, 'for-each-ref', '--format=%(refname)%00%(objectname)%00%(worktreepath)%00%(symref)', ref)
  return lines === ref + '\0' + b.head + '\0\0\n'
}
function server(p: MachinePort) {
  if (p.kind !== 'workspace' || !p.owner || !p.process || !p.pid || p.port === 47800) return
  return {
    kind: 'server' as const,
    id: p.id,
    pid: p.pid,
    port: p.port,
    process: p.process,
    worktree: p.owner.worktreeId,
  }
}
const same = (a: TidyResource, b: TidyResource) =>
  JSON.stringify(TidyResource.parse(a)) === JSON.stringify(TidyResource.parse(b))
export class TidyResources {
  private readonly since = new Map<string, number>()
  private readonly evidence = new Map<string, RemovedBranch>()
  constructor(
    private readonly hosts: TidyHosts,
    private readonly record: (b: RemovedBranch) => Promise<void>,
    private readonly now = Date.now,
    private readonly run = git,
    private readonly store?: Settings,
  ) {
    for (const row of store?.getSetting<RemovedBranch[]>(key, []) ?? []) this.evidence.set(identity(row), row)
  }
  remember(row: RemovedBranch) {
    const id = identity(row)
    if (this.evidence.get(id)?.head === row.head) return
    this.evidence.delete(id)
    this.evidence.set(id, row)
    if (this.evidence.size > 200) this.evidence.delete(this.evidence.keys().next().value!)
    this.store?.setSetting(key, [...this.evidence.values()])
  }
  private async branches(host: string) {
    const result: { item: Branch; cwd: string }[] = []
    if (!this.hosts.summaries().some((h) => h.id === host && h.isLocal)) return result
    if (![...this.evidence.values()].some((e) => e.hostId === host)) return result
    const { repos, worktrees, truncated } = await this.hosts.worktrees(host)
    if (truncated) return result
    for (const { hostId, repoId, branch, head } of this.evidence.values()) {
      if (hostId !== host) continue
      const repo = repos.find((r) => r.id === repoId && !r.hidden && !r.folderOnly)
      if (
        !repo ||
        repo.worktreeBaseRef === branch ||
        repo.worktreeBaseRef?.endsWith('/' + branch) ||
        worktrees.some((w) => w.repoId === repoId && w.branch === branch)
      )
        continue
      const item = { kind: 'branch' as const, repoId, branch, head }
      if (await unused(repo.path, item, this.run).catch(() => false)) result.push({ item, cwd: repo.path })
    }
    return result
  }
  private async servers(host: string) {
    const { machine } = this.hosts.machineFor(host)
    const [ports, agents, trees, terminals] = await Promise.all([
      machine.ports(),
      this.hosts.openAgents(host),
      this.hosts.tree(host),
      this.hosts.localTerminals?.(host) ?? [],
    ])
    const idle = new Set(
      trees.flatMap((r) => r.worktrees.filter((w) => !w.terminals.some((t) => !t.ended)).map((w) => w.id)),
    )
    const seen = new Set<string>(),
      out: TidyResource[] = []
    const prefix = JSON.stringify(host) + ':'
    const daemon = this.hosts.summaries().find((h) => h.id === host)?.daemon
    const known = !daemon || daemon.terminals === false || daemon.state === 'connected'
    if (known && !ports.unavailable && !agents.truncated) {
      for (const p of ports.ports) {
        const row = server(p)
        if (
          !row ||
          !idle.has(row.worktree) ||
          agents.agents.some((a) => a.worktreeId === row.worktree) ||
          terminals.some((t) => (t.alive || t.recoveryError) && t.worktreeId === row.worktree)
        )
          continue
        if (ports.ports.some((x) => x.pid === p.pid && (x.owner?.worktreeId !== row.worktree || x.port === 47800)))
          continue
        const key = prefix + JSON.stringify(row)
        seen.add(key)
        if (!this.since.has(key)) this.since.set(key, this.now())
        if (this.now() - this.since.get(key)! >= 30 * 60_000) out.push(row)
      }
    }
    for (const k of this.since.keys()) if (k.startsWith(prefix) && !seen.has(k)) this.since.delete(k)
    return out
  }
  async list(host: string) {
    return [...(await this.branches(host)).map((x) => x.item), ...(await this.servers(host))]
  }
  async remove(host: string, item: TidyResource) {
    if (item.kind === 'server') {
      const found = (await this.servers(host)).some((x) => same(x, item))
      if (!found) return false
      const r = await this.hosts.machineFor(host).machine.stopPort({ pid: item.pid, port: item.port })
      return r.state === 'stopped'
    }
    const row = (await this.branches(host)).find((x) => same(x.item, item))
    if (!row) return false
    const { branch, repoId, head } = item
    await this.record({ hostId: host, branch, repoId, head })
    if (!(await unused(row.cwd, item, this.run))) return false
    await this.run(row.cwd, 'update-ref', '--no-deref', '-d', 'refs/heads/' + branch, head)
    this.evidence.delete(identity({ hostId: host, repoId, branch, head }))
    this.store?.setSetting(key, [...this.evidence.values()])
    return true
  }
}
