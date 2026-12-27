import { type UnlockGate } from '../../admin/unlock.js'
import type { PitterClient } from './types.js'
import { sessionToken } from './auth.js'
import { createTransport } from './transport.js'
import { hosts } from './hosts.js'
import { devices } from './devices.js'
import { files } from './files.js'
import { settings } from './settings.js'
import { browser } from './browser.js'
import { services } from './services.js'

/**
 * With a session token, connects to the server as the local Mac's window (Bearer, ?token); without one, as a registered device (cookie).
 */
export function createHttpClient(
  base = location.origin,
  token = sessionToken(),
  opts: { onRevoked?: () => void; gate?: UnlockGate; httpOnly?: boolean } = {},
): PitterClient & { dispose(): void } {
  const ctx = createTransport(base, token, opts)
  return {
    dispose: ctx.dispose,
    ...hosts(ctx),
    ...ctx.socket,
    ...devices(ctx),
    ...files(ctx),
    ...settings(ctx),
    ...browser(ctx),
    ...services(ctx),
  }
}
