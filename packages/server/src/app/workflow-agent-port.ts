import { explain } from '../hosts/engine-router.js'
import { composeFirstMessage } from '@pitter/protocol'
import type { AgentPort } from '../workflows/workflow-engine.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { TeamsService } from '../teams/teams.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { AgentRelay } from '../agents/agent-relay.js'

export function workflowAgentPort(
  deps: Pick<OrcaDeps, 'createAgentSession' | 'readAgent'>,
  hosts: Pick<HostsService, 'connection' | 'router'>,
  agents: Pick<AgentRelay, 'send' | 'setFence'>,
  teams: Pick<TeamsService, 'addWork'>,
  watcher: Pick<AgentStatusWatcher, 'find'>,
): AgentPort {
  return {
    // Nothing is sent to the main conversation. Continue the session this run opened, or create a new one (with the instructions in the first message).
    dispatch: async (member, ref, text, open) => {
      if (open) {
        hosts.router?.check(open.hostId, open.sessionId, member.engine)
        await agents.send(open.hostId, open.sessionId, text)
        return open
      }
      if (!ref) throw new Error(`${member.name} has no default team space to use`)
      const pick = hosts.router?.pick(ref.hostId, member.engine, member.model)
      const { sessionId, fence } = await deps.createAgentSession(hosts.connection(ref.hostId), {
        worktreeId: ref.worktreeId,
        permissionMode: 'ask',
        agent: pick?.agent ?? member.engine,
        text: explain(composeFirstMessage(member, text), pick),
        ...(pick
          ? pick.model
            ? { model: pick.model }
            : {}
          : {
              ...(member.model ? { model: member.model } : {}),
              ...(member.effort ? { effort: member.effort } : {}),
            }),
      })
      hosts.router?.recordStart(ref.hostId, sessionId, member.engine, pick)
      agents.setFence(ref.hostId, sessionId, fence)
      const made = { hostId: ref.hostId, worktreeId: ref.worktreeId, sessionId }
      teams.addWork(member.id, made)
      return made
    },
    read: async (hostId, id) => (await deps.readAgent(hosts.connection(hostId), { id, limit: 80 })).entries,
    worktree: (hostId, sessionId) => watcher.find(hostId, sessionId)?.worktreeId,
    status: (hostId, sessionId) => watcher.find(hostId, sessionId)?.status,
  }
}
