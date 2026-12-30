import type { WsOptions } from './ws-options.js'
type AgentWsOptions = Pick<WsOptions, 'teams' | 'watcher'>
export function observeOption(opts: AgentWsOptions, hostId: string, sessionId: string, model?: string, agent?: string) {
  const session = opts.watcher.find(hostId, sessionId)
  opts.teams.maintenance?.see(
    model,
    session?.agent ?? agent,
    session?.worktreeId ? { hostId, worktreeId: session.worktreeId } : undefined,
  )
}
