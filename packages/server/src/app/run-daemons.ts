import type { AgentStatusWatcher } from '../agents/agent-status.js'
import { autoUpdateDaemons } from '../hosts/daemon-auto-update.js'
import type { DaemonLinks } from '../hosts/daemon-links.js'
import { readSettings, type SettingsStore } from '../hosts/settings-routes.js'
import { agentsBusy } from './server-busy.js'

/** Connects to the linked computers and keeps their daemon current if the user turned that on. Returns how to stop both. */
export async function runDaemons({
  links,
  store,
  watcher,
  log,
}: {
  links: DaemonLinks
  store: SettingsStore
  watcher: Pick<AgentStatusWatcher, 'list'>
  log: (line: string) => void
}): Promise<() => void> {
  await links.start()
  const stopUpdates = autoUpdateDaemons({
    links,
    enabled: () => readSettings(store).updateLinkedComputers,
    busy: (id) => agentsBusy(watcher, id),
    log,
  })
  return () => {
    stopUpdates()
    links.stop()
  }
}
