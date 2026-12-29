type Family = string | null | undefined
const ligatureFamilies = [
  'cascadia code',
  'cascadia mono',
  'commit mono',
  'dank mono',
  'fira code',
  'fira mono',
  'geist mono',
  'hasklig',
  'iosevka',
  'jetbrains mono',
  'jetbrainsmono',
  'maple mono',
  'monoid',
  'monolisa',
  'operator mono',
  'pragmatapro',
  'recursive',
  'victor mono',
]
export function fontFamilyHasKnownLigatures(fontFamily: Family) {
  const primary = fontFamily?.split(',', 1)[0]?.toLowerCase()
  return !!primary && ligatureFamilies.some((font) => primary.includes(font))
}

export function resolveTerminalLigaturesEnabled(mode: 'auto' | 'on' | 'off' | null | undefined, fontFamily: Family) {
  return mode === 'on' || (mode !== 'off' && fontFamilyHasKnownLigatures(fontFamily))
}
