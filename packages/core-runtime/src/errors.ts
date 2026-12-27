/** It is unknown whether the request reached orca. Call again only with the same ID. The original text, which may contain addresses, is kept only in cause. */
export class SendOutcomeUnknown extends Error {
  constructor(
    readonly method: string,
    cause: unknown,
    readonly stage?: 'terminal-submit',
  ) {
    super(`${method}: cannot tell whether the request was handled.`, { cause })
    this.name = 'SendOutcomeUnknown'
  }
}

/** Sorts errors during sending. If it certainly ended before sending, the original error is used as is. */
export function transportError(method: string, e: unknown): unknown {
  const data = (e as { data?: unknown } | undefined)?.data as { requestSent?: unknown } | undefined
  return data?.requestSent === false ? e : new SendOutcomeUnknown(method, e)
}

/** The conversation cannot be cleared because the agent is working or waiting for an answer. Nothing changed. */
export class ClearBlocked extends Error {
  constructor() {
    super(
      'The conversation cannot be cleared right now. Send /clear again after the current work or pending question is finished.',
    )
    this.name = 'ClearBlocked'
  }
}

/** The agent or account does not support auto-approval. The permission did not change. */
export class AutoPermissionUnavailable extends Error {
  constructor() {
    super('Auto-approval is not available on this device or account. Choose another permission.')
    this.name = 'AutoPermissionUnavailable'
  }
}

/** The question is already finished or changed. This answer did not go to the agent. */
export class QuestionGone extends Error {
  constructor() {
    super('This question is already finished or has changed.')
    this.name = 'QuestionGone'
  }
}

/** The queued message was already delivered or is gone. Nothing changed. */
export class QueuedGone extends Error {
  constructor() {
    super('This message was already delivered or is gone.')
    this.name = 'QueuedGone'
  }
}

/** The message was edited elsewhere in the meantime. It was not overwritten. */
export class QueuedChanged extends Error {
  constructor() {
    super('This message changed in the meantime.')
    this.name = 'QueuedChanged'
  }
}

/** Adapter failures exposed to HTTP and CLI clients without their wire payloads. */
export abstract class RpcFailure extends Error {
  abstract readonly method: string
  abstract readonly code: string
}
export abstract class InvalidReply extends Error {
  abstract readonly method: string
}
export abstract class UnsupportedAnswer extends Error {}
export abstract class DictationRefused extends Error {}
