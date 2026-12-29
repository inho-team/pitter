import type { ApiError } from '@pitter/protocol'
import { errorText, serverText, uiText } from '../i18n/server-text.js'
export class ApiFailure extends Error {
  /** The message is in the language of the screen. */
  readonly error: ApiError
  constructor(error: ApiError) {
    const message = serverText(error.message)
    super(message)
    this.error = { ...error, message }
  }
}

export function errorMessage(error: unknown, translate?: (text: string) => string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const message = raw.replace(/^(?:(?:Type)?Error:\s*)+/i, '').trim()
  if (
    /^(failed to fetch|load failed|networkerror|network request failed|fetch failed|the operation timed out|timeout)/i.test(
      message,
    ) ||
    (error instanceof Error && error.name === 'TimeoutError')
  )
    return uiText('errors.connection')
  return errorText(message, translate)
}
