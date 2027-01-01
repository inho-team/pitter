import { externalUrl } from '@pitter/protocol/external-url'

/**
 * Opens a link that came from a message, a page, a terminal or a bot in a new tab.
 * Anything that is not a web address is dropped. Returns whether it was opened, so a
 * caller can keep a dialog open when the link cannot be used.
 */
export function openLink(value: unknown, allow: readonly string[] = []) {
  const url = externalUrl(value, allow)
  if (url) window.open(url, '_blank', 'noopener,noreferrer')
  return url !== undefined
}
