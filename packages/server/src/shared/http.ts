import { timingSafeEqual } from 'node:crypto'
import { bodyLimit } from 'hono/body-limit'
import {
  UnsupportedAnswer,
  AutoPermissionUnavailable,
  RpcFailure,
  QuestionGone,
  QueuedChanged,
  QueuedGone,
  SendOutcomeUnknown,
  DictationRefused,
  InvalidReply,
} from '@pitter/core-runtime/errors'
import type { ApiError } from '@pitter/protocol'
import { DaemonRequestFailed, HostNotFound, ProjectAccessDenied } from './errors.js'

export const claimBodyLimit = bodyLimit({
  maxSize: 4096,
  onError: (c) =>
    c.json({ code: 'bad_request', message: 'Registration data is too large. Try again.' } satisfies ApiError, 413),
})

export function sameToken(given: string | undefined, expected: string): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function cookieValue(cookie: string | undefined, name: string): string | undefined {
  return cookie?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1]
}

export const missingWorktree = {
  code: 'worktree_gone',
  message: 'This worktree is no longer on this computer.',
} satisfies ApiError
export function missingGitTarget(e: unknown) {
  return e instanceof RpcFailure && e.method.startsWith('git.') && e.code === 'selector_not_found'
}

export class ExecutionLocked extends Error {
  constructor() {
    super('Unlock admin access and try again.')
  }
}
/** Turns an error into an ApiError for the screen. Input values such as pairing codes are left out. */
export function toApiError(e: unknown): { status: 400 | 403 | 404 | 502 | 500; body: ApiError } {
  if (e instanceof ExecutionLocked) return { status: 403, body: { code: 'locked', message: e.message } }
  if (e instanceof ProjectAccessDenied) return { status: 403, body: { code: 'forbidden', message: e.message } }
  if (e instanceof HostNotFound) return { status: 404, body: { code: 'host_not_found', message: e.message } }
  if (e instanceof InvalidReply)
    return { status: 502, body: { code: 'device_unexpected_response', message: e.message } }
  if (missingGitTarget(e)) return { status: 404, body: missingWorktree }
  if (e instanceof RpcFailure) return { status: 502, body: { code: 'device_error', message: e.message } }
  if (e instanceof SendOutcomeUnknown)
    return {
      status: 502,
      body: {
        code: e.stage === 'terminal-submit' ? 'terminal_submit_unknown' : 'outcome_unknown',
        message: e.message,
      },
    }
  if (e instanceof QueuedChanged) return { status: 400, body: { code: 'conflict', message: e.message } }
  if (e instanceof QuestionGone || e instanceof QueuedGone)
    return { status: 400, body: { code: 'request_gone', message: e.message } }
  if (e instanceof UnsupportedAnswer) return { status: 400, body: { code: 'answer_unsupported', message: e.message } }
  if (e instanceof DictationRefused || e instanceof AutoPermissionUnavailable)
    return { status: 400, body: { code: 'bad_request', message: e.message } }
  if (e instanceof DaemonRequestFailed)
    return { status: 500, body: { code: 'internal', message: e.message, daemonFailure: e.failure } }
  return { status: 500, body: { code: 'internal', message: e instanceof Error ? e.message : String(e) } }
}
