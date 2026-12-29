export type HiddenCharacterKind = 'tag' | 'zero-width' | 'direction' | 'variation-selector' | 'control' | 'other'
export type HiddenCharacterRemoval = { count: number; kinds: HiddenCharacterKind[] }

// oxlint-disable-next-line no-control-regex -- preserve tabs and line breaks while filtering C0 and C1 codes
const invisible = /[\p{Default_Ignorable_Code_Point}\p{Cs}\ufff9-\ufffb\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u
const categories: [RegExp, HiddenCharacterKind][] = [
  [/[\u{e0000}-\u{e007f}]/u, 'tag'],
  [/\p{Variation_Selector}/u, 'variation-selector'],
  [/\p{Bidi_Control}/u, 'direction'],
  [/\p{Cc}/u, 'control'],
  [/[\u034f\u00ad\u180e\u200b-\u200d\u2060-\u2064\ufeff]/u, 'zero-width'],
]

const joiningScripts = [
  'Arabic',
  'Syriac',
  'Nko',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Oriya',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Sinhala',
  'Myanmar',
  'Khmer',
  'Mongolian',
  'Tibetan',
]
const joins = new RegExp(joiningScripts.map((script) => '\\p{Script=' + script + '}').join('|'), 'u')

// Non-ideographic bases with standardized glyph variants (VS1–VS7).
const variantBases = [
  /[0‘’“”ℋℐℒℛℬℰℱℳ∅∩∪∽≂≃≈≨≩≲≳⊊⊋⊓⊔⊕⊗⊜⋍⋚-⋝⦷⨼⨽⩬⪝⪞⪬⪭⫋⫌、。！，．０：；？]/u,
  /[\u1031\u1000\u1002\u1004\u1010\u1011\u1015\u1019\u101a\u101c\u101d\u1022\u1075\u1078\u107a\u1080]/u,
  /[\u31c0\u31c6\u31c9\u31cf-\u31d2\u31d4\u31d5\u31d7\u31db-\u31dd\u31e5]/u,
  /[\ua856\ua85c\ua85e-\ua860\ua868\uaa60-\uaa66\uaa6b\uaa6c\uaa6f\uaa7a]/u,
  /[\u{10ac5}\u{10ac6}\u{10ad6}\u{10ad7}\u{10ae1}\u{13000}-\u{13455}\u{13460}-\u{143fa}]/u,
  /[𝒜𝒞𝒟𝒢𝒥𝒦𝒩-𝒬𝒮-𝒵𝓏\u{1db10}]/u,
]

// England, Scotland and Wales are represented by a black flag and a complete tag sequence.
const flags = ['gbeng', 'gbsct', 'gbwls'].map(
  (code) => Array.from(code, (c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('') + '\u{e007f}',
)

function contributesToGlyph(char: string, base: string, following: string, emoji: boolean) {
  if (char === '\u200c' || char === '\u200d') {
    if (base !== '\u061c' && joins.test(base)) return true
    return char === '\u200d' && emoji && /\p{Extended_Pictographic}/u.test(following)
  }
  if (!/\p{Variation_Selector}/u.test(char)) return false
  if (char === '\ufe0e' || char === '\ufe0f') return /\p{Emoji}/u.test(base)
  const selector = char.codePointAt(0)!
  if (selector < 0xfe00) return /\p{Script=Mongolian}/u.test(base)
  if (/\p{Ideographic}/u.test(base)) return selector >= 0xe0100 || selector <= 0xfe02
  return selector <= 0xfe06 && variantBases.some((pattern) => pattern.test(base))
}

export function stripHiddenPromptCharacters(raw: string): { text: string; removed: HiddenCharacterRemoval | null } {
  if (!invisible.test(raw)) return { text: raw, removed: null }
  const kinds = new Set<HiddenCharacterKind>()
  let count = 0
  let text = ''
  let previous = ''
  let emoji = false
  let offset = 0
  let flagEnd = 0
  for (const char of raw) {
    offset += char.length
    if (char === '🏴') {
      const suffix = flags.find((flag) => raw.startsWith(flag, offset))
      if (suffix) flagEnd = offset + suffix.length
    }
    if (
      offset > flagEnd &&
      char !== '\u061c' &&
      invisible.test(char) &&
      !contributesToGlyph(char, previous, String.fromCodePoint(raw.codePointAt(offset) ?? 0), emoji)
    ) {
      kinds.add(categories.find(([pattern]) => pattern.test(char))?.[1] ?? 'other')
      count++
      continue
    }
    if (!/[\p{Emoji_Modifier}\ufe0e\ufe0f]/u.test(char)) emoji = /\p{Extended_Pictographic}/u.test(char)
    previous = char
    text += char
  }
  return { text, removed: count ? { count, kinds: [...kinds] } : null }
}
