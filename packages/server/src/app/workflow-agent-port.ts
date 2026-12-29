import { startingAs } from '../hosts/agent-usage.js'
import { sha256 } from '../projects/git-contents.js'
import { localWork } from '../agents/local-work.js'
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
  hosts: Pick<HostsService, 'connection' | 'router' | 'localSessions'> & Partial<Pick<HostsService, 'localProjects'>>,
  agents: Pick<AgentRelay, 'send' | 'setFence'>,
  teams: Pick<TeamsService, 'addWork'>,
  watcher: Pick<AgentStatusWatcher, 'find'>,
): AgentPort {
  return {
    // Nothing is sent to the main conversation. Continue the session this run opened, or create a new one (with the instructions in the first message).
    dispatch: async (member, ref, text, open, requestId = '') => {
      const place = open ?? ref
      if (!place) throw new Error(`${member.name} has no default team space to use`)
      if (place.worktreeId.startsWith('bot::')) throw new Error('Choose a project folder.')
      const local = localWork(hosts, place.hostId)
      if (hosts.localSessions && !local) throw new Error('Choose a project folder.')
      if (local && !requestId) throw new Error('Start the task again.')
      if (open) {
        if (local)
          await startingAs(member, place.worktreeId, () => local.sendToAgent({ id: open.sessionId, text, requestId }))
        else {
          hosts.router?.check(open.hostId, open.sessionId, member.engine)
          await startingAs(member, place.worktreeId, () => agents.send(open.hostId, open.sessionId, text))
        }
        return open
      }
      const pick = hosts.router?.pick(place.hostId, member.engine, member.model)
      const { model, effort } = pick ? { model: pick.model, effort: undefined } : member
      const options = {
        worktreeId: place.worktreeId,
        permissionMode: 'ask' as const,
        agent: pick?.agent ?? member.engine,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
      }
      const first = explain(composeFirstMessage(member, text), pick)
      let sessionId: string
      if (local) {
        sessionId = 'work-' + sha256(requestId)
        await local.createEmptyAgentSession({ ...options, sessionId })
        await startingAs(member, place.worktreeId, () => local.sendToAgent({ id: sessionId, text: first, requestId }))
      } else {
        const created = await startingAs(member, place.worktreeId, () =>
          deps.createAgentSession(hosts.connection(place.hostId), { ...options, text: first }),
        )
        sessionId = created.sessionId
        agents.setFence(place.hostId, sessionId, created.fence)
      }
      hosts.router?.recordStart(place.hostId, sessionId, member.engine, pick)
      const made = { hostId: place.hostId, worktreeId: place.worktreeId, sessionId }
      teams.addWork(member.id, made)
      return made
    },
    result(hostId, requestId, timeoutMs) {
      return localWork(hosts, hostId)
        ?.waitForAgent({ requestId, timeoutMs })
        .then((result) => {
          if (result.status === 'done' && result.outcome === 'success') return result.answer ?? ''
          throw new Error('Could not confirm completion. Check the conversation before trying again.')
        })
    },
    read: async (hostId, id) => {
      const local = localWork(hosts, hostId)
      const args = { id, limit: 80 }
      return (await (local ? local.readAgent(args) : deps.readAgent(hosts.connection(hostId), args))).entries
    },
    worktree: (hostId, sessionId) => watcher.find(hostId, sessionId)?.worktreeId,
    status: (hostId, sessionId) => watcher.find(hostId, sessionId)?.status,
  }
}
