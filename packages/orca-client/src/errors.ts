import { RpcFailure, UnsupportedAnswer } from '@pitter/core-runtime/errors'
export {
  SendOutcomeUnknown,
  transportError,
  ClearBlocked,
  AutoPermissionUnavailable,
  QuestionGone,
  QueuedGone,
  QueuedChanged,
} from '@pitter/core-runtime/errors'

/** orca returned the request as failed. */
export class OrcaRpcError extends RpcFailure {
  constructor(
    readonly method: string,
    readonly code: string,
    readonly detail: string,
    readonly data?: unknown,
  ) {
    super(`${method}: ${code}: ${detail}`)
    this.name = 'OrcaRpcError'
  }
}

/** The device's orca does not accept this kind of answer. Nothing was sent. */
export class AnswerUnsupported extends UnsupportedAnswer {
  constructor() {
    super('Update orca on this device to answer.')
    this.name = 'AnswerUnsupported'
  }
}

/** orca clearly answered that it did not accept the text. orca remembers this answer with the request ID, so use a new ID to send again. */
export class SendRefused extends OrcaRpcError {
  constructor(method: string, code: string, message: string) {
    super(method, code, message)
    this.name = 'SendRefused'
  }
}
