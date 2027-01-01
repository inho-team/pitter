import type { LocalSessions } from '../agents/local-session.js'
import type { BotInbox, WaitReason } from '../storage/bot-inbox.js'
import type { Address, Scope } from '../storage/bot-messages.js'
import type { ClusterRouter } from '../hosts/cluster-routing.js'
import type { FleetInbox } from '../hosts/fleet-inbox.js'
import type { HostsService } from '../hosts/hosts-service.js'

// The transport owns the inbox and grants. No state or authority comes from the HTTP client.
export type FleetRuntime = {
  inbox: BotInbox
  router: ClusterRouter
  access(project: string, recipient: Address): boolean | undefined
  allowed: Scope
  hookReady(recipient: Address): boolean | undefined
  now?: () => number
}

export function fleetReader(runtime: FleetRuntime, hosts: HostsService, sessions: LocalSessions): FleetInbox {
  function reason(project: string, recipient: Address): WaitReason | undefined {
    const { hostId } = recipient
    const session = sessions.fleetSession(recipient)
    if (!session || hosts.isHidden(hostId, session.worktreeId)) return
    if (hosts.usageProject(hostId, session.worktreeId)?.id !== project) return
    if (runtime.access(project, recipient) !== true) return
    const hook = runtime.hookReady(recipient)
    const capacity = runtime.router.aiCapacity(hostId, runtime.now?.() ?? Date.now())
    if (typeof hook !== 'boolean' || capacity === undefined) return
    if (session.busy) return 'busy'
    if (!hook) return 'hook'
    return capacity === 0 ? 'slots' : 'ready'
  }
  return {
    inbox: runtime.inbox,
    now: runtime.now,
    allowed: ({ project, sender, recipient }) => {
      const permitted = runtime.allowed({ project, sender, recipient })
      if (typeof permitted !== 'boolean') throw new Error('Missing message permission')
      return permitted
    },
    reason,
  }
}
