import type { DaemonFailure } from '@pitter/protocol'

export class ProjectAccessDenied extends Error {}

export class HostNotFound extends Error {
  constructor(id: string) {
    super(`No such device: ${id}`)
  }
}

/** Cannot be read or sent. 409 means the current state did not allow it. 504 means it is unknown whether it was processed. The command shows the text as is. */
export class LookupError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 502 | 504,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause })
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
