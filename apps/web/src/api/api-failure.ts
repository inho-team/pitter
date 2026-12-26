import type { ApiError } from '@pitter/protocol'
import { serverText } from '../i18n/index.js'
export class ApiFailure extends Error {
  /** The message is in the language of the screen. */
  readonly error: ApiError
  constructor(error: ApiError) {
    const message = serverText(error.message)
    super(message)
    this.error = { ...error, message }
  }
}
