import { shell } from 'electron'
import { externalUrl } from '@pitter/protocol/external-url'

/**
 * Hands a link to the system browser or to the app the scheme belongs to.
 *
 * Only web addresses pass. A caller that opens a settings screen of the operating system
 * lists its own schemes in `allow`, such as `['ms-settings:']`. Resolves to whether the
 * link was handed over, so a caller can fall back to showing it instead.
 */
export async function openExternalLink(value: unknown, allow: readonly string[] = []) {
  const url = externalUrl(value, allow)
  if (!url) return false
  try {
    await shell.openExternal(url)
    return true
  } catch {
    return false
  }
}
