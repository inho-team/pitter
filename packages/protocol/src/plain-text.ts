// Control characters and characters that change text direction. They can clear the screen or disguise the order of the characters.
const UNSAFE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

/** One line of multi-line text. */
export const noControl = (s: string) => s.replace(UNSAFE, '')

/** A one-line value. Whitespace is collapsed so that it cannot imitate another line or column (two spaces). */
export const flat = (s: string) => s.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim()

const divider = /^[—–─━=* _~·•-]{2,}$/u
const sender = /^(?:[—–─━=*_~·•-]+\s*)?(?:\[pitter\]|from\s*:|orca_session)/i
// oxlint-disable-next-line no-control-regex -- strip terminal CSI and OSC sequences before parsing visible text
const ansi = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\))/g

function plainLine(line: string) {
  return flat(
    line
      .replace(/^(?:(?:#{1,6}|>|[-*+]|\d+\.)\s+)+/, '')
      .replace(/!?\[([^\]\n]+)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`/g, ''),
  )
}

function clip(text: string, max: number) {
  if (text.length <= max) return text
  return text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '') + '…'
}

/** Display only. Skip leading sender envelopes, then take one line per fenced code block. */
export function plainPreview(text: string, max: number, firstOnly = false): string {
  const parts: string[] = []
  let header = false
  let fenced = false
  let codeShown = false
  let length = 0
  for (const raw of text.replace(ansi, '').split(/\r\n?|\n/)) {
    const line = raw.trim()
    if (!header && /^(```|~~~)/.test(line)) {
      fenced = !fenced
      codeShown = false
      continue
    }
    if (!line || divider.test(line)) {
      header = false
      continue
    }
    if (header || (fenced && codeShown)) continue
    const value = plainLine(line)
    if (!parts.length && sender.test(value)) {
      header = true
      continue
    }
    if (!value) continue
    parts.push(value)
    codeShown = fenced
    length += value.length + 1
    if (firstOnly || length > max) break
  }
  return clip(parts.join(' '), max)
}

/** Preserve explicitly chosen names, but reject an empty name or an internal envelope. */
export function cleanChatTitle(text: string | null | undefined, named = false): string | undefined {
  if (!text) return undefined
  if (named) {
    const name = text.replace(ansi, '').trim()
    if (name && !/[\r\n]/.test(name) && !divider.test(name) && !sender.test(plainLine(name))) return clip(name, 120)
  }
  return plainPreview(text, 120, true) || undefined
}
