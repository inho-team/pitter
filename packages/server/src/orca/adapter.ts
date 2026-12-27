import { EventEmitter } from 'node:events'
import { realOrcaDeps, type HostConnectionLike, type OrcaDeps } from './orca-deps.js'

export type { OrcaDeps } from './orca-deps.js'

export const disabledReason = 'Orca connections are disabled.'

async function unavailable(): Promise<never> {
  throw new Error(disabledReason)
}

// A saved device can still own a daemon. Keep its identity without opening a socket or scheduling retries.
function offline(): HostConnectionLike {
  return Object.assign(new EventEmitter(), {
    state: { kind: 'disconnected' as const, reason: disabledReason, retryAt: 0 },
    start() {},
    stop() {},
    reportFailure() {},
  })
}

export function serverAdapter(
  { orca, orcaEnabled = process.env.PITTER_ORCA !== 'off' }: { orca?: OrcaDeps; orcaEnabled?: boolean },
  home: string,
): OrcaDeps {
  const deps = orca ? { ...orca } : realOrcaDeps()
  if (orcaEnabled) {
    deps.setOrcaClientHome(home)
    return deps
  }
  return {
    ...deps,
    disabled: true,
    hostConnection: offline,
    pairFromCode: unavailable,
    localPairingCode: unavailable,
    localControlPairing: unavailable,
    revokeLocalPairing: unavailable,
  }
}
