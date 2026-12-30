import { isDaemonTerminal } from '@pitter/app-core/terminal-id'
import type { HostSummary } from '@pitter/protocol'
import type { Pane } from './store-types.js'
export * from '@pitter/app-core/terminal-id'

export function isLocalTerminal(
  hosts: readonly HostSummary[],
  { hostId, terminalId }: Pick<Pane, 'hostId' | 'terminalId'>,
) {
  return (
    isDaemonTerminal(terminalId) &&
    terminalId.length > 'krill:'.length &&
    hosts.some((h) => h.id === hostId && h.isLocal)
  )
}
