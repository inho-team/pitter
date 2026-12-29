import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import type { At } from '../callers/cli-caller.js'
import { LookupError, reason } from '../shared/errors.js'

export const READS = new Set(['read', 'windows'])
export function computerFailure(at: At, e: unknown): LookupError {
  if (e instanceof SendOutcomeUnknown)
    return new LookupError(
      504,
      `${at.host}: It is unknown whether this was processed. Do not send it again; check with pitter computer read.`,
      e,
    )
  return new LookupError(502, `${at.host}: ${reason(e)}`, e)
}
