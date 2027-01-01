import type { ApiErrorCode, DaemonFailure } from '@pitter/protocol'

export class ProjectAccessDenied extends Error {}

export class HostNotFound extends Error {
  constructor(id: string) {
    super(`No such device: ${id}`)
  }
}

/** Cannot be read or sent. 409 means the current state did not allow it. 504 means it is unknown whether it was processed. The command shows the text as is. */
export class LookupError extends Error {
  /** Shown to the caller instead of the code that the status alone would give. */
  readonly code?: ApiErrorCode
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 502 | 504,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause })
  }
}

/** Three tries of the same work failed in a row. Only the user can ask for another one. */
export class CircuitBroken extends LookupError {
  override readonly code = 'circuit_broken' as const
  constructor(message: string) {
    super(409, message)
  }
}

export function reason(e: unknown) {
  return e instanceof LookupError ? e.message : 'Could not connect.'
}

/** A daemon request that failed. toApiError passes the reason on to the screens. */
export class DaemonRequestFailed extends Error {
  constructor(
    readonly failure: DaemonFailure,
    message: string,
  ) {
    super(message)
  }
}
