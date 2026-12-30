import { toApiError } from '../shared/http.js'
export class SettingsError extends Error {}
export function invalid(): never {
  throw new SettingsError('Check the item and the change.')
}
export function settingsError(error: unknown): ReturnType<typeof toApiError> {
  if (error instanceof SettingsError) return { status: 400, body: { code: 'bad_request', message: error.message } }
  return toApiError(error)
}
