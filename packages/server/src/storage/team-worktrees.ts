import type { AgentTeamRun } from '@pitter/protocol'
import type { Store } from './store.js'

export const isolatedKey = (host: string, worktree: string) => 'agent-team.isolated.' + JSON.stringify([host, worktree])
export const activeKey = 'agent-team.active'
export const teamRunKey = (id: string) => 'agent-team.run.' + id

type Settings = Pick<Store, 'getSetting'>

// Team membership survives a restart, including runs still waiting for a confirmed stop.
export function teamWorktrees(store: Settings | undefined, host: string) {
  const held = new Set<string>()
  if (!store) return held
  for (const id of store.getSetting<string[]>(activeKey, [])) {
    const run = store.getSetting<AgentTeamRun | null>(teamRunKey(id), null)
    if (!run) throw new Error('Cannot verify team membership.')
    if (run.host === host) for (const member of run.members) held.add(member.worktree)
  }
  return held
}

// A local server owns one Store. Reserve before the first await so a new team cannot attach mid-removal.
const removing = new WeakMap<Settings, Set<string>>()
const key = (host: string, worktree: string) => JSON.stringify([host, worktree])

export function removalPending(store: Settings, host: string, worktree: string) {
  return removing.get(store)?.has(key(host, worktree)) === true
}

export function reserveRemoval(store: Settings, host: string, worktree: string) {
  const pending = removing.get(store) ?? new Set<string>()
  const id = key(host, worktree)
  if (pending.has(id) || teamWorktrees(store, host).has(worktree)) return
  removing.set(store, pending)
  pending.add(id)
  return () => pending.delete(id)
}
