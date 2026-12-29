import type { HostSummary } from '@pitter/protocol'
import { terminalLaunchSupport, type HostState } from '../orca/client.js'
import type { StoredHost } from '../storage/store.js'

export function summarize(stored: StoredHost, state: HostState): HostSummary {
  const base = { id: stored.id, name: stored.name, isLocal: stored.isLocal }
  switch (state.kind) {
    case 'connecting':
      return { ...base, state: 'connecting' }
    case 'connected':
      return {
        ...base,
        state: 'connected',
        appVersion: state.version.appVersion,
        terminalLaunch: terminalLaunchSupport(state.capabilities),
        ...(state.terminalHost ? { terminalHost: state.terminalHost } : {}),
        verified: state.version.verified,
        latencyMs: state.latencyMs,
      }
    case 'disconnected':
      return { ...base, state: 'disconnected', reason: state.reason, retryAt: state.retryAt }
  }
}
