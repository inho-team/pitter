import { uiText } from '../i18n/server-text.js'

type Schema<T> = { safeParse(body: unknown): { data?: T | undefined } }

/** Refuses a response the screen cannot use, so the caller keeps the data it has. The error never quotes the response. */
export function checked<T>(schema: Schema<T>, body: unknown, message = uiText('errors.failed')): T {
  const { data } = schema.safeParse(body)
  if (data === undefined) throw new Error(message)
  return data
}

/** Checks only that the lists are there. One unusual item does not hide the rest, and the size of a list does not matter. */
export function withLists<T extends object>(body: T, ...lists: (keyof T)[]): T {
  if (!lists.every((key) => Array.isArray((body as Partial<T> | null | undefined)?.[key])))
    throw new Error(uiText('errors.failed'))
  return body
}
