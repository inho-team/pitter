import { computerNotSent, OrcaRpcError, SendOutcomeUnknown, UnexpectedOrcaResponse } from '@pitter/orca-client'
import { type At } from '../callers/cli-caller.js'
import { LookupError, reason } from '../shared/errors.js'
import { NotYet, plain, READ_AGAIN } from './computer-target.js'
import { isRevoked, RECONNECT } from './computer-links.js'

const NEEDS_FRONT =
  'This action cannot be done in the background. First see whether set or action can do it; if not, add --front --reason <reason> to the same command.'
/** Calls that change nothing. */
export const READS = new Set(['read', 'windows', 'app list'])
export function computerFailure(at: At, what: string, e: unknown, recorded = false): LookupError {
  const make = (status: 502 | 504 | 400 | 403, message: string) => new LookupError(status, `${at.host}: ${message}`, e)
  if (e instanceof SendOutcomeUnknown || (recorded && e instanceof UnexpectedOrcaResponse && !READS.has(what)))
    return make(504, 'It is unknown whether this was processed. Do not send it again; check with pitter computer read.')
  if (isRevoked(e)) return make(403, RECONNECT)
  if (!(e instanceof OrcaRpcError)) return make(502, reason(e))
  return rpcFailure(at, what, e, make)
}
function rpcFailure(
  at: At,
  what: string,
  e: OrcaRpcError,
  make: (status: 502 | 504 | 400 | 403, message: string) => LookupError,
) {
  const maybe =
    READS.has(what) || computerNotSent(e) ? '' : ' It may have been sent, so check with pitter computer read.'
  switch (e.code) {
    case 'app_not_found':
    case 'window_not_found':
    case 'window_stale':
      return new NotYet(
        404,
        `${at.host}: no such app or window.${maybe || ' Look again with pitter computer windows.'}`,
        e,
      )
    case 'screen_locked':
      return make(502, 'The screen is locked. The user has to wake that device and unlock it.' + maybe)
    case 'permission_denied':
      return make(
        502,
        'orca lacks a required permission. The user has to run orca computer permissions on that device.' + maybe,
      )
    case 'app_blocked':
      return make(403, 'This app cannot be controlled.')
    case 'system_shortcut_blocked':
      return make(
        403,
        'Shortcuts that quit an app or end the login session are not allowed. Use a menu or button, or ask the user.',
      )
    case 'element_not_found':
      return make(400, READ_AGAIN)
    case 'background_unavailable':
      return make(400, NEEDS_FRONT)
    case 'window_not_focused':
      if (computerNotSent(e)) return make(400, NEEDS_FRONT)
  }
  return make(502, `${plain(e.message)}${maybe}`)
}
