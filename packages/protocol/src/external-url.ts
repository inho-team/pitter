/** Web addresses every caller may open. */
const WEB_SCHEMES = ['http:', 'https:']

/** Characters the URL parser would quietly drop before deciding what the address means. */
const hidden = (value: string) => [...value].some((c) => c <= '\u001f' || c === '\u007f')

/**
 * Reads a link that came from a message, a page, a terminal or a bot and returns the
 * address to open, or nothing when it must not be opened.
 *
 * Only web addresses pass. A caller that needs a system address of its own lists its
 * schemes in `allow`, each written in lower case with the colon, such as `['ms-settings:']`.
 * An address that carries a name or a password never passes.
 */
export function externalUrl(value: unknown, allow: readonly string[] = []): string | undefined {
  if (typeof value !== 'string' || hidden(value) || value !== value.trim()) return
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return
  }
  if (!WEB_SCHEMES.includes(url.protocol) && !allow.includes(url.protocol)) return
  if (url.username || url.password) return
  return url.href
}
