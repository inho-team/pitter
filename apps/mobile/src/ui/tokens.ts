import { contrastOf, mixColor, readableColor, skinPalette, SKIN_COLORS, SKINS, type Skin } from '@pitter/protocol'

// Mobile headers and the wide-screen rail share the same night colors to reduce glare.
const night = {
  pitter: ['#1f2a40', '#b9c1cf'],
  navy: ['#1b2840', '#b9c1cf'],
  purple: ['#321c40', '#d6c3e0'],
  white: ['#2a2f3a', '#c2c5cc'],
  black: ['#000000', '#c2c2c2'],
  blue: ['#17305e', '#bccbe8'],
} as const

function headerColors(skin: Skin, theme: Theme) {
  const dark = theme === 'dark'
  const c = SKIN_COLORS[skin][theme]
  const [bar, dim] = night[skin]
  // The phone head keeps the logo orange. Only the desktop navigation of the default skin is neutral.
  const headBar = dark ? bar : skin === 'white' ? c.control : skin === 'pitter' ? c.accentFill : c.brandBar
  const alpha = dark && skin !== 'black' ? 0.09 : skin === 'pitter' ? 0.3 : 0.13
  const headField = !dark && skin === 'white' ? c.canvas : mixColor(headBar, '#ffffff', alpha)
  const grounds = [headBar, headField]
  const on = dark ? (skin === 'pitter' ? c.strong : '#ffffff') : c.brandOn
  const muted = dark ? dim : skin === 'pitter' ? '#3a2220' : c.brandMuted
  return { headBar, headField, headOn: readableColor(on, grounds), headMuted: readableColor(muted, grounds) }
}

export type Theme = 'dark' | 'light'

function palette(skin: Skin, theme: Theme) {
  const dark = theme === 'dark'
  const colors = SKIN_COLORS[skin][theme]
  const p = skinPalette(skin, theme)
  const needBg = dark ? '#2c1614' : mixColor(colors.canvas, p.warning, 0.14)
  const needSoft = dark ? '#2a2029' : '#fff3ee'
  const grounds = [colors.deep, colors.canvas, colors.raised, colors.card, colors.control, needBg, needSoft]
  const diffAdd = dark ? '#10271a' : '#e3f5ea'
  const diffDel = dark ? '#331715' : needBg
  const code = (color: string) => readableColor(color, [colors.canvas, diffAdd, diffDel])
  const badgeWork = p.ansi.blue[0]
  const badgeDone = p.ansi.green[0]
  const badgeOn = readableColor(p.ansi.white[1], [p.danger, badgeWork, badgeDone])
  return {
    deep: colors.deep,
    canvas: colors.canvas,
    raised: colors.raised,
    card: colors.card,
    control: colors.control,
    lineSubtle: colors.lineSubtle,
    lineControl: colors.lineControl,
    accentFill: colors.accentFill,
    accentOn: colors.accentOn,
    strong: readableColor(colors.strong, grounds),
    body: readableColor(colors.body, [...grounds, diffAdd, diffDel]),
    muted: readableColor(colors.muted, [...grounds, diffAdd, diffDel]),
    accentText: readableColor(colors.accentText, grounds),
    ...headerColors(skin, theme),
    need: readableColor(dark ? '#ff9a90' : p.red, grounds),
    needBg,
    needSoft,
    needLine: dark ? '#5b3a38' : '#f6cdbf',
    work: readableColor(p.blue, grounds),
    done: readableColor(p.green, grounds),
    idle: readableColor(colors.muted, grounds),
    dangerFill: p.danger,
    dangerOn: badgeOn,
    badgeFill: p.danger,
    badgeOn,
    badgeWork,
    badgeDone,
    codeKeyword: code(p.purple),
    codeString: code(dark ? p.green : '#1a6b40'),
    codeNumber: code(dark ? p.yellow : '#7a5200'),
    codeCall: code(p.blue),
    codeComment: code(dark ? '#8d939d' : '#5c626b'),
    diffAdd,
    diffDel,
  }
}
export type Palette = Record<keyof ReturnType<typeof palette>, string>
/** 스킨과 테마마다 하나. 같은 조합은 늘 같은 객체라 화면이 헛되이 다시 그려지지 않는다. */
export const SKIN_PALETTES = Object.fromEntries(
  SKINS.map((skin) => [skin, { dark: palette(skin, 'dark'), light: palette(skin, 'light') }]),
) as Record<Skin, Record<Theme, Palette>>

/** Clock and battery color that is easier to read on a background. */
const statusBar = (background: string) =>
  contrastOf('#000000', background) >= contrastOf('#ffffff', background) ? 'dark' : 'light'
export const headStatusBar = (colors: Palette) => statusBar(colors.headBar)
export const bodyStatusBar = (colors: Palette) => statusBar(colors.canvas)

/** DESIGN.md의 토큰 이름. */
export const COLOR_NAMES: Record<keyof Palette, string> = {
  deep: 'bg.deep',
  canvas: 'bg.canvas',
  raised: 'bg.raised',
  card: 'bg.card',
  control: 'bg.control',
  lineSubtle: 'line.subtle',
  lineControl: 'line.control',
  strong: 'text.strong',
  body: 'text.body',
  muted: 'text.muted',
  accentFill: 'accent.fill',
  accentOn: 'accent.on',
  accentText: 'accent.text',
  headBar: 'head.bar',
  headField: 'head.field',
  headOn: 'head.on',
  headMuted: 'head.muted',
  need: 'status.need',
  needBg: 'status.need-bg',
  needSoft: 'status.need-soft',
  needLine: 'status.need-line',
  badgeFill: 'badge.fill',
  badgeOn: 'badge.on',
  badgeWork: 'badge.work',
  badgeDone: 'badge.done',
  work: 'status.work',
  done: 'status.done',
  idle: 'status.idle',
  dangerFill: 'danger.fill',
  dangerOn: 'danger.on',
  codeKeyword: 'code.keyword',
  codeString: 'code.string',
  codeNumber: 'code.number',
  codeCall: 'code.call',
  codeComment: 'code.comment',
  diffAdd: 'diff.add.bg',
  diffDel: 'diff.del.bg',
}

export const SIZES = {
  'radius.control': 8,
  'radius.card': 12,
  'radius.floating': 24,
  'size.column': 720,
  'size.sheet': 480,
  'radius.sheet': 16,
  'radius.pill': 999,
  'radius.tile': 14,
  'radius.panel': 18,
  'size.avatar': 40,
  'size.fab': 56,
  'size.icon': 24,
  'size.list': 320,
  'size.list.narrow': 280,
  'size.rail': 76,
  'size.row.bot': 84,
  'size.tabbar': 56,
  'size.touch': 48,
  'space.1': 4,
  'space.2': 8,
  'space.3': 12,
  'space.4': 16,
  'space.6': 24,
  'space.8': 32,
} as const

/** Text roles (DESIGN.md section 3). Weights 700 and 800 are only for tab titles, group names, speakers, and rows that need an answer. */
export const TYPE = {
  'screen-title': { fontSize: 22, fontWeight: '600', lineHeight: 28 },
  section: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  'row-title': { fontSize: 16, fontWeight: '600', lineHeight: 22 },
  body: { fontSize: 16, fontWeight: '400', lineHeight: 24 },
  support: { fontSize: 14, fontWeight: '400', lineHeight: 20 },
  code: { fontSize: 13, lineHeight: 20, fontWeight: '400' },
  caption: { fontVariant: ['tabular-nums'] as ['tabular-nums'], fontSize: 12, fontWeight: '500', lineHeight: 16 },
  location: { fontSize: 12, fontWeight: '400', lineHeight: 16 },
  'head-title': { fontSize: 22, fontWeight: '800', lineHeight: 28 },
  group: { fontSize: 15, fontWeight: '700', lineHeight: 20 },
  list: { fontSize: 17, fontWeight: '400', lineHeight: 24 },
  'list-strong': { fontSize: 17, fontWeight: '700', lineHeight: 24 },
  name: { fontSize: 16, fontWeight: '700', lineHeight: 22 },
  preview: { fontSize: 15, fontWeight: '400', lineHeight: 21 },
  meta: { fontVariant: ['tabular-nums'] as ['tabular-nums'], fontSize: 13, fontWeight: '400', lineHeight: 18 },
  badge: { fontVariant: ['tabular-nums'] as ['tabular-nums'], fontSize: 13, fontWeight: '700', lineHeight: 18 },
} as const

export const PRESS = {
  button: { opacity: 0.7 },
  surface: { scale: 0.97, inMs: 100, outMs: 160 },
  row: { releaseMs: 150 },
} as const
export const BADGE = { size: 20, ring: 2, from: 0.9, enterMs: 150 } as const
export const ELEVATION = {
  floating: '0 2px 6px rgba(0,0,0,0.15)',
  sheet: '0 -8px 32px rgba(0,0,0,0.40)',
  popover: '0 8px 24px rgba(0,0,0,0.32)',
} as const
// Remote video, previews, logos and recovery screens have their own background in both themes.
export const FIXED = {
  screen: '#000',
  onScreen: '#F2F2F0',
  screenHint: '#C9C9C5',
  screenCover: 'rgba(0,0,0,0.62)',
  assistant: '#24324d',
  avatarOn: '#ffffff',
  logo: '#111827',
  recoveryInk: '#111',
  recovery: '#fff',
  preview: '#fff',
} as const
export const OVERLAY = 'rgba(0,0,0,0.5)'
export const MOTION = {
  swap: 150,
  enter: 160,
  press: 120,
  change: 200,
  sheet: 280,
  reduced: 100,
  easing: [0.2, 0, 0, 1],
} as const
export const HAPTICS = {
  error: 'notification-error',
  grab: 'impact-light',
  select: 'selection',
  success: 'notification-success',
  warning: 'notification-warning',
} as const
export const concentricRadius = (parent: number, inset: number) => Math.max(parent - inset, 0)
export const BUBBLE = { maxWidth: '85%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20 } as const

export const TALK_GRID = { glyph: 16, indent: 24, chevron: 14, turnLine: 32, turnTarget: 44 } as const
const inset = 5
const diameter = SIZES['size.touch'] - 2 * inset
export const ROUND_CONTROL = {
  inset,
  shape: {
    width: diameter,
    height: diameter,
    borderRadius: concentricRadius(SIZES['radius.floating'], inset),
    alignItems: 'center',
    justifyContent: 'center',
  },
} as const
