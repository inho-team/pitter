import { memberOf } from '@pitter/protocol'
import { activeStart, type AgentUsage } from '../hosts/agent-usage.js'
import type { ServerServices } from './server-services.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { TeamsService } from '../teams/teams.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { ChannelService } from '../channels/channels.js'

export function meterAgents(
  ledger: AgentUsage,
  deps: Pick<ServerServices['deps'], 'sendToAgent' | 'sendAgentMessage' | 'createAgentSession' | 'waitForAgent'>,
  hosts: HostsService,
  teams: TeamsService,
  watcher: AgentStatusWatcher,
  channels: ChannelService,
) {
  const { sendToAgent, sendAgentMessage, createAgentSession, waitForAgent } = deps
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
  deps.createAgentSession = (...args) =>
    ledger.run(
      {
        ...describe(hosts.usageHost(args[0]), undefined, args[1].worktreeId),
        inputBytes: Buffer.byteLength(args[1].text),
      },
      () => createAgentSession(...args),
      true,
    )
  deps.sendAgentMessage = (...args) =>
    ledger.run(
      { ...describe(hosts.usageHost(args[0]), args[1]), inputBytes: Buffer.byteLength(args[3]) },
      () => sendAgentMessage(...args),
      true,
    )
  deps.sendToAgent = (conn, args) => {
    const hostId = hosts.usageHost(conn)
    return ledger.run(
      {
        ...describe(hostId, args.id),
        inputBytes: Buffer.byteLength(args.text),
        request: JSON.stringify([hostId, args.requestId]),
      },
      () => sendToAgent(conn, args),
      true,
    )
  }
  deps.waitForAgent = async (conn, args) => {
    const host = hosts.usageHost(conn)
    const result = await waitForAgent(conn, args)
    if (result.status === 'done' || result.status === 'refused')
      ledger.finish(JSON.stringify([host, args.requestId]), result.status === 'done' ? result.outcome : 'failure')
    return result
  }
  return describe
}
