import type { WsOptions } from './ws-options.js'
import type { OrcaConnection } from '@pitter/orca-client'
type AgentWsOptions = Pick<WsOptions, 'teams' | 'watcher' | 'deps'>

type Choice = { agent: string; model?: string | undefined }
export function observeStart(
  opts: AgentWsOptions,
  target: { hostId: string; conn: OrcaConnection },
  sessionId: string,
  first: Choice & { worktreeId: string },
  pick?: Choice,
  memberModel?: string,
) {
  const ledger = opts.teams.maintenance
  if (!ledger) return
  const place = { hostId: target.hostId, worktreeId: first.worktreeId }
  const agent = pick?.agent ?? first.agent
  const model = pick ? pick.model : (first.model ?? memberModel)
  if (model) return ledger.see(model, agent, place)
  // A catalog entry is not evidence of use. Read the session's actual default.
  void opts.deps
    .agentOptions(target.conn, sessionId)
    .then(({ current }) => ledger.see(current.model, agent, place))
    .catch(() => {})
}
export function observeOption(opts: AgentWsOptions, hostId: string, sessionId: string, model?: string, agent?: string) {
  const session = opts.watcher.find(hostId, sessionId)
  opts.teams.maintenance?.see(
    model,
    session?.agent ?? agent,
    session?.worktreeId ? { hostId, worktreeId: session.worktreeId } : undefined,
  )
}
