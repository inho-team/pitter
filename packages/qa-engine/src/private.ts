import { redact } from '@pitter/recovery'

/**
 * Replaces emails, addresses, tokens and home folders. `redact` also breaks every `@name` so that GitHub notifies
 * nobody. Such a name can be code, as in `@media`, so it is put back.
 */
export const mask = (text: string) => redact(text).value.replaceAll('\u200b', '')

export const holdsPrivateText = (text: string) => mask(text) !== text

/** A name that is safe in a file name, a view id and a test name. */
export const slug = (text: string, fallback: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^[-0-9]+|-$/g, '') || fallback
