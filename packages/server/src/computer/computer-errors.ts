import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import type { At } from '../callers/cli-caller.js'
import { LookupError, reason } from '../shared/errors.js'

/** Nothing was sent. Unlike a missing permission, another read is enough. */
export class FrameStale extends LookupError {
  override readonly code = 'frame_stale' as const
  constructor() {
    super(
      409,
      'Nothing was sent. The window changed, or the coordinates are not from a recent read. Run pitter computer read --shot again and choose the coordinates from it.',
    )
  }
}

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
