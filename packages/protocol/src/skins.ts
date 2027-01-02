/** A skin sets the colors of the navigation area and the accent color. The background and text of the body follow only the theme. */
export const SKINS = ['pitter', 'navy', 'purple', 'white', 'black', 'blue'] as const
export type Skin = (typeof SKINS)[number]
export const DEFAULT_SKIN: Skin = 'pitter'
export const isSkin = (v: unknown): v is Skin => (SKINS as readonly unknown[]).includes(v)

export const SKIN_NAMES: Record<Skin, { ko: string; en: string }> = {
  pitter: { ko: '주황', en: 'Orange' },
  navy: { ko: '남색', en: 'Navy' },
  purple: { ko: '보라색', en: 'Purple' },
  white: { ko: '흰색', en: 'White' },
  black: { ko: '검정색', en: 'Black' },
  blue: { ko: '파랑색', en: 'Blue' },
}

/** Converts only values saved by earlier versions. */
export function storedSkin(value: unknown): Skin {
  if (isSkin(value)) return value
  switch (value) {
    case 'graphite':
      return 'black'
    case 'plum':
      return 'purple'
    case 'sea':
      return 'blue'
    default:
      return DEFAULT_SKIN
  }
}

export type SkinColors = {
  /** Background of conversations and menus on wide screens. The phone uses canvas. */
  deep: string
  canvas: string
  raised: string
  card: string
  control: string
  lineSubtle: string
  lineControl: string
  strong: string
  body: string
  muted: string
  /** Background of accent buttons and the text on them. */
  accentFill: string
  accentOn: string
  /** Accent text and lines used directly on the background. Kept apart from fill so that they are not confused with status colors. */
  accentText: string
  brandBar: string
  brandSide: string
  brandSelected: string
  brandOn: string
  brandInk: string
  brandMuted: string
}

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

/** The color from mixed with to by ratio (0–1). */
export function mixColor(from: string, to: string, ratio: number): string {
  const b = channels(to)
  const mixed = channels(from).map((v, i) => Math.round(v + (b[i]! - v) * ratio))
  return '#' + mixed.map((v) => v.toString(16).padStart(2, '0')).join('')
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** WCAG contrast (1–21). All colors are #rrggbb. */
export function contrastOf(a: string, b: string): number {
  return contrastRatio(luminance(a), luminance(b))
}

function contrastRatio(a: number, b: number) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** Keep a passing swatch unchanged. Search toward the most legible endpoint in 1% sRGB steps. */
export function readableColor(color: string, grounds: readonly string[], minimum = 4.5): string {
  const levels = grounds.map(luminance)
  const score = (ink: string) => {
    const level = luminance(ink)
    return Math.min(...levels.map((ground) => contrastRatio(level, ground)))
  }
  if (score(color) >= minimum) return color
  const end = score('#ffffff') > score('#000000') ? '#ffffff' : '#000000'
  for (let step = 1; step <= 100; step++) {
    const candidate = mixColor(color, end, step / 100)
    if (score(candidate) >= minimum) return candidate
  }
  throw new RangeError(`No readable shade of ${color} on ${grounds.join(', ')}`)
}

// Named ANSI pairs, normal and bright. The UI uses the bright set on dark backgrounds.
const ansi = {
  black: ['#111827', '#77839a'],
  red: ['#b3261e', '#f8a59e'],
  green: ['#1e7446', '#7fd1a0'],
  yellow: ['#8f6300', '#e8c468'],
  blue: ['#2d5bc9', '#8fb4ff'],
  magenta: ['#7442b8', '#c9a2f2'],
  cyan: ['#1756ba', '#6fa0f2'],
  white: ['#fff8ef', '#ffffff'],
} as const
const navy = ansi.black[0]
const [ivory, white] = ansi.white
const orange = '#f07454'
const logo = { fill: [orange, orange], ink: ['#9c4a16', '#ffcfae'] } as const

// The last highlight is blended over the side at 55%. These stops reproduce the original selections.
const presets = {
  pitter: { bar: white, side: '#fff1ec', highlight: '#ffb299', ink: '#20191a', dim: '#6b4436', accent: logo },
  navy: { bar: navy, side: '#1b2840', highlight: '#526f9d', ink: '#f5f8ff', dim: '#c0cbdf', accent: logo },
  purple: {
    bar: '#39164b',
    side: '#4a205e',
    highlight: '#965cbd',
    ink: '#fcf5ff',
    dim: '#e4c8ee',
    accent: { fill: ['#744192', '#b98ad6'], ink: ['#744192', '#e4c8ee'] },
  },
  white: { bar: white, side: white, highlight: '#c8d0dc', ink: '#171b24', dim: '#515968', accent: logo },
  black: { bar: '#000000', side: '#101010', highlight: '#5c5c5c', ink: '#f5f5f5', dim: '#c2c2c2', accent: logo },
  blue: {
    bar: '#1047ac',
    side: ansi.cyan[0],
    highlight: '#4880e2',
    ink: white,
    dim: '#e0edff',
    accent: { fill: ansi.cyan, ink: [ansi.cyan[0], '#b9d3ff'] },
  },
} as const

// The default skin follows the theme. The other skins keep one navigation color in both themes.
const nightChrome: Partial<Record<Skin, SkinPalette['chrome']>> = {
  pitter: { bar: '#2a1a14', side: '#1c1512', highlight: '#533024', ink: '#f5e9e4', dim: '#d3b9ae' },
}

export type SkinPalette = {
  bg: string
  fg: string
  ansi: Record<keyof typeof ansi, readonly [string, string]>
  ramp: Record<'control' | 'raised' | 'line', string>
  chrome: Record<'bar' | 'side' | 'highlight' | 'ink' | 'dim', string>
  fill: string
  accent: string
  red: string
  green: string
  yellow: string
  blue: string
  purple: string
  danger: string
  caution: string
  warning: string
  ref: string
  engine: string
}

export function skinPalette(skin: Skin, theme: 'dark' | 'light'): SkinPalette {
  const dark = theme === 'dark'
  const index = dark ? 1 : 0
  const { accent, ...day } = presets[skin]
  const chrome = (dark && nightChrome[skin]) || day
  return {
    // Cool ramp stops calibrated against the original DESIGN.md swatches.
    ramp: dark
      ? { control: '#455776', raised: '#212d46', line: '#475772' }
      : { control: '#dde1e7', raised: white, line: '#5c6372' },
    bg: dark ? '#0d1320' : white,
    fg: dark ? ivory : navy,
    ansi,
    chrome,
    fill: accent.fill[index],
    accent: accent.ink[index],
    red: ansi.red[index],
    green: ansi.green[index],
    yellow: ansi.yellow[index],
    blue: ansi.blue[index],
    purple: ansi.magenta[index],
    danger: dark ? '#c9382c' : ansi.red[0],
    caution: dark ? '#eab308' : '#ca8a04',
    warning: '#f2685e',
    ref: dark ? '#f39a8d' : '#b4432f',
    engine: dark ? '#e39a6b' : '#a9521f',
  }
}

export function deriveSkin({ bg, fg, chrome, fill, accent, ansi, ramp }: SkinPalette): SkinColors {
  const [navy, slate] = ansi.black
  const white = ansi.white[1]
  const dark = luminance(bg) <= 0.5
  const control = mixColor(bg, ramp.control, 0.5)
  const canvas = dark ? mixColor(bg, control, 0.16) : bg
  const raised = mixColor(bg, ramp.raised, 0.5)
  const card = mixColor(raised, control, dark ? 0.27 : 0)
  const grounds = [bg, canvas, raised, card, control]
  const muted = readableColor(dark ? mixColor(slate, white, 0.32) : ramp.line, grounds)
  const brandSelected = mixColor(chrome.side, chrome.highlight, 0.55)
  const on = (...fills: string[]) => readableColor(fills.every((c) => contrastOf(navy, c) >= 4.5) ? navy : white, fills)
  return {
    deep: bg,
    canvas,
    raised,
    card,
    control,
    lineSubtle: dark ? mixColor(bg, ramp.line, 0.5) : mixColor(control, muted, 0.08),
    lineControl: readableColor(dark ? slate : mixColor(muted, bg, 0.223), [canvas, raised, card], 3),
    strong: readableColor(fg, grounds),
    body: readableColor(dark ? mixColor(white, slate, 0.29) : mixColor(fg, '#555e6d', 0.5), grounds),
    muted,
    accentFill: fill,
    accentOn: on(fill),
    accentText: readableColor(accent, grounds),
    brandBar: chrome.bar,
    brandSide: chrome.side,
    brandSelected,
    brandOn: on(chrome.bar, brandSelected),
    brandInk: readableColor(chrome.ink, [chrome.side]),
    brandMuted: readableColor(chrome.dim, [chrome.side]),
  }
}

export const SKIN_COLORS = Object.fromEntries(
  SKINS.map((id) => [id, { dark: deriveSkin(skinPalette(id, 'dark')), light: deriveSkin(skinPalette(id, 'light')) }]),
) as Record<Skin, { dark: SkinColors; light: SkinColors }>
