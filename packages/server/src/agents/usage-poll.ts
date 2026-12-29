import type { HostsService } from '../hosts/hosts-service.js'
import type { EngineUsage } from '@pitter/protocol'
export function usageReader(
  hosts: Pick<HostsService, 'router' | 'summaries'> & {
    usageFor(hostId: string): { usage: { get(): Promise<EngineUsage[]> } }
  },
  alertEnabled: () => boolean,
  gateEnabled: () => boolean,
  onUsage: (host: string, name: string, engines: EngineUsage[]) => void,
  log: (line: string) => void,
) {
  const usage = hosts.router!
  return (onlyNew = false) => {
    const alert = alertEnabled()
    const gate = usage.proactive() || (usage.wanted() && gateEnabled())
    if (!alert && !gate) return
    for (const h of hosts.summaries()) {
      if (h.state !== 'connected' || (onlyNew && (!gate || !usage.claim(h.id)))) continue
      try {
        const u = hosts.usageFor(h.id)
        void usage
          .read(h.id, u.usage.get())
          .then((engines) => {
            if (alert) onUsage(h.id, h.name, engines)
          })
          .catch((e: unknown) =>
            log(`could not read usage: ${h.id.slice(0, 8)}: ${e instanceof Error ? e.message : String(e)}`),
          )
      } catch {
        // A device that dropped in the meantime waits for the next round
      }
    }
  }
}
