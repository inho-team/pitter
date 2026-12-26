import { REQUEST_MS } from '../request-timeout.js'
import { ApiFailure } from '../api-failure.js'
import type { ApiError, WhoAmI } from '@pitter/protocol'

export { ApiFailure } from '../api-failure.js'
/** Could not reach the Pitter server (network down, Pitter off behind Tailscale, and so on). Kept separate from registration problems. */
export class ServerUnreachable extends Error {}

/** Session token: the value injected by Electron, or the ?token= query during development. */
export function sessionToken(): string {
  return window.pitter?.sessionToken ?? new URLSearchParams(location.search).get('token') ?? ''
}

/** The phone registers its device with a registration code. The server sets the device cookie. */
export async function claimDevice(code: string, name: string, base = location.origin): Promise<WhoAmI> {
  const r = await fetch(`${base}/api/v1/pair`, {
    signal: AbortSignal.timeout(REQUEST_MS),
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name }),
  })
  const body = (await r.json()) as unknown
  if (!r.ok) throw new ApiFailure(body as ApiError)
  return body as WhoAmI
}

/**
 * Asks whether this device is already registered through its cookie. 401 or 403 means not registered (undefined).
 * Other failures (502 and so on), network errors and non-JSON responses count as not reaching the server.
 */
export async function deviceWhoami(base = location.origin): Promise<WhoAmI | undefined> {
  let r: Response
  try {
    r = await fetch(`${base}/api/v1/whoami`, { signal: AbortSignal.timeout(REQUEST_MS), credentials: 'same-origin' })
  } catch (e) {
    throw new ServerUnreachable((e as Error).message)
  }
  if (r.status === 401 || r.status === 403) return undefined
  if (!r.ok) throw new ServerUnreachable(`whoami ${r.status}`)
  try {
    return (await r.json()) as WhoAmI
  } catch {
    throw new ServerUnreachable('whoami: response is not JSON')
  }
}
