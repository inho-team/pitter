import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { HostsService } from '../hosts/hosts-service.js'

export function watchLocalWork(hosts: HostsService, watcher: AgentStatusWatcher, notify: (working: number) => void) {
  let last = 0
  const count = () => {
    const local = hosts.summaries().find((h) => h.isLocal)
    // When disconnected the state is unknown, so it does not count as working.
    const now = local?.state === 'connected' ? watcher.list(local.id).filter((s) => s.status === 'working').length : 0
    if (now === last) return
    last = now
    notify(now)
  }
  watcher.on('agents', count)
  hosts.on('hosts', count)
  return () => {
    watcher.off('agents', count)
    hosts.off('hosts', count)
  }
}
