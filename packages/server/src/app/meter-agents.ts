import { memberOf } from '@pitter/protocol'
import { activeStart } from '../hosts/agent-usage.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { TeamsService } from '../teams/teams.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { ChannelService } from '../channels/channels.js'

export function meterAgents(
  hosts: HostsService,
  teams: TeamsService,
  watcher: AgentStatusWatcher,
  channels: ChannelService,
) {
  function describe(hostId: string | undefined, sessionId?: string, tree?: string) {
    const first = activeStart()
    const channel =
      sessionId && hostId
        ? channels.snapshot().sessions.find((x) => x.hostId === hostId && x.sessionId === sessionId)
        : undefined
    const members = teams.snapshot().members
    const bot =
      first?.bot ??
      (sessionId && hostId && teams.assistant.owns(hostId, sessionId)
        ? teams.assistant.bot
        : channel
          ? members.find((m) => m.id === channel.memberId)
          : memberOf(members, { hostId, sessionId }))
    const worktree =
      tree ??
      first?.tree ??
      channel?.worktreeId ??
      (hostId && sessionId ? watcher.find(hostId, sessionId)?.worktreeId : undefined)
    return { bot, project: hostId && worktree ? hosts.usageProject(hostId, worktree) : undefined }
  }
  return describe
}
