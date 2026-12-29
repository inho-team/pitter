import type { SearchAddon } from '@xterm/addon-search'
type SearchOptions = Parameters<SearchAddon['findNext']>[1]

export function escapeRegex(str: string) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// oxlint-disable-next-line no-misleading-character-class -- these are individual combining marks
const partialGlyph = /[\u0300-\u0344\u0346-\u036f\u11a8-\u11ff\u3099\u309a]/
// BMP letters whose one-character lowercase mapping is missing from non-Unicode /i.
const caseAlternates = new Map<string, string>()
for (const capital of 'ϴẞᾈᾉᾊᾋᾌᾍᾎᾏᾘᾙᾚᾛᾜᾝᾞᾟᾨᾩᾪᾫᾬᾭᾮᾯᾼῌῼΩKÅ') {
  const lower = capital.toLowerCase()
  caseAlternates.set(lower, capital)
  caseAlternates.set(capital, lower)
}

function literalPattern(query: string, caseSensitive = false) {
  const composed = query.normalize()
  if (composed === query.normalize('NFD')) return null
  const equivalents = Array.from(composed, (letter) => {
    const forms = new Set([letter, letter.normalize('NFD')])
    if (!caseSensitive) {
      const other = caseAlternates.get(letter) ?? caseAlternates.get(letter.toLowerCase())
      if (other) forms.add(other)
    }
    return forms.size === 1 ? escapeRegex(letter) : '(?:' + Array.from(forms, escapeRegex).join('|') + ')'
  })
  // A decomposed final consonant belongs to the preceding syllable.
  return '(?:' + escapeRegex(query) + '|' + equivalents.join('') + ')(?!' + partialGlyph.source + ')'
}

export function safeFind(
  search: (term: string, options?: SearchOptions) => boolean,
  term: string,
  options?: SearchOptions,
) {
  const pattern = options?.regex ? null : literalPattern(term, options?.caseSensitive)
  try {
    return pattern ? search(pattern, { ...options, regex: true }) : search(term, options)
  } catch (error) {
    if (error instanceof Error && /only accepts positive integers/i.test(error.message)) return false
    if (options?.regex && error instanceof SyntaxError) return search('', options)
    throw error
  }
}

export function buildTerminalSearchOptions({
  wholeWord,
  caseSensitive,
  regex,
  incremental = false,
}: {
  wholeWord?: boolean
  caseSensitive: boolean
  regex: boolean
  incremental?: boolean
}): SearchOptions {
  const matchBackground = '#5c4a00'
  return {
    wholeWord,
    caseSensitive,
    regex,
    incremental,
    decorations: {
      matchBackground,
      matchBorder: matchBackground,
      matchOverviewRuler: '#ffcc00',
      activeMatchBackground: '#c4580e',
      activeMatchBorder: '#ffcf6b',
      activeMatchColorOverviewRuler: '#ff9900',
    },
  }
}

const utf8 = new TextEncoder()
export function terminalSearchError(query: string, regex: boolean) {
  if (query.length > 2048 || utf8.encode(query).byteLength > 2048) return 'term.shortenSearch'
  if (regex) {
    try {
      RegExp(query)
    } catch {
      return 'term.invalidRegex'
    }
  }
  return null
}
