import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { contrastOf, DEFAULT_SKIN, SKIN_COLORS, SKIN_NAMES, SKINS, type Skin } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { ago, asking, translator } from '../src/i18n/text'
import {
  PRESS,
  BADGE,
  ELEVATION,
  MOTION,
  HAPTICS,
  bodyStatusBar,
  concentricRadius,
  COLOR_NAMES,
  headStatusBar,
  SIZES,
  SKIN_PALETTES,
  TYPE,
  type Palette,
  type Theme,
} from '../src/ui/tokens'

const doc = readFileSync(fileURLToPath(import.meta.resolve('../../../DESIGN.md')), 'utf8')
const token = (name: string) =>
  doc.match(new RegExp(`^- \\*\\*${name.replaceAll('.', '\\.')}\\*\\*: \`([^\`]+)\``, 'm'))?.[1]

const row = (name: string) =>
  doc
    .split('\n')
    .find((l) => l.startsWith(`| ${name} |`))
    ?.split('|')
    .slice(2, -1)
    .map((c) => c.trim().replaceAll('`', ''))
const THEMES = ['dark', 'light'] as const
// DESIGN.md also covers desktop navigation. Check those colors directly against the shared palette.
const names = {
  ...COLOR_NAMES,
  brandBar: 'brand.bar',
  brandSide: 'brand.side',
  brandSelected: 'brand.selected',
  brandOn: 'brand.on',
  brandInk: 'brand.ink',
  brandMuted: 'brand.muted',
}
const KEYS = Object.keys(names) as (keyof typeof names)[]
const documentedColors = (skin: Skin, theme: Theme) => ({ ...SKIN_COLORS[skin][theme], ...SKIN_PALETTES[skin][theme] })

test.each(SKINS)('the clock and battery can be read in the %s skin, by day and by night', (skin) => {
  const ink = { dark: '#000000', light: '#ffffff' }
  for (const theme of THEMES) {
    const colors = SKIN_PALETTES[skin][theme]
    expect(bodyStatusBar(colors)).toBe(theme === 'light' ? 'dark' : 'light')
    expect(contrastOf(ink[bodyStatusBar(colors)], colors.canvas)).toBeGreaterThan(4.5)
    expect(contrastOf(ink[headStatusBar(colors)], colors.headBar)).toBeGreaterThan(4.5)
  }
})

test('모바일 탐색 색은 head 토큰으로만 제공한다', () => {
  expect(Object.keys(COLOR_NAMES).filter((key) => key.startsWith('brand'))).toEqual([])
  expect(Object.keys(SKIN_PALETTES.pitter.light).sort()).toEqual(Object.keys(COLOR_NAMES).sort())
})

test('주황 스킨의 레일은 밤에 밝기를 낮추고 선택 칸에서도 대비를 유지한다', () => {
  for (const theme of THEMES)
    expect(doc).toContain(`- color.${theme}.head.on on color.${theme}.head.field: minimum 4.5:1`)
  const { light, dark } = SKIN_PALETTES.pitter
  expect(light.headBar).toBe('#f07454')
  expect(dark.headBar).toBe('#1f2a40')
  expect(contrastOf(light.headOn, light.headBar)).toBeCloseTo(6.19, 2)
  expect(contrastOf(light.headOn, light.headField)).toBeCloseTo(8.55, 2)
})

test('기본 스킨의 색은 DESIGN.md의 토큰과 같다', () => {
  for (const theme of THEMES)
    for (const key of KEYS)
      expect([theme, key, documentedColors(DEFAULT_SKIN, theme)[key]]).toEqual([
        theme,
        key,
        token(`color.${theme}.${names[key]}`),
      ])
})

test('스킨마다 다른 색은 DESIGN.md의 표와 같고 상태 색은 모든 스킨에서 같다', () => {
  expect(row('Token')).toEqual([...SKINS])
  for (const skin of SKINS) expect(row(skin)?.[0]).toBe(SKIN_NAMES[skin].ko)
  for (const theme of THEMES)
    for (const key of KEYS.filter((k) => k !== 'idle')) {
      const name = `color.${theme}.${names[key]}`
      const want = row(name) ?? SKINS.map(() => token(name))
      expect([name, ...SKINS.map((s) => documentedColors(s, theme)[key])]).toEqual([name, ...want])
    }
})

test('DESIGN.md의 대비 기준을 스킨 6개의 두 테마가 모두 넘는다', () => {
  const pairs = [...doc.matchAll(/^- color\.(dark|light)\.(\S+) on color\.\1\.(\S+): minimum ([\d.]+):1$/gm)]
  expect(pairs.length).toBeGreaterThan(100)
  const key = (name: string) => KEYS.find((k) => names[k] === name)!
  const short = SKINS.flatMap((skin) =>
    pairs.flatMap(([, theme, ink, ground, least]) => {
      const colors = documentedColors(skin, theme as Theme)
      const got = contrastOf(colors[key(ink!)], colors[key(ground!)])
      return got < Number(least) ? [`${skin} ${theme} ${ink} on ${ground}: ${got.toFixed(2)}`] : []
    }),
  )
  expect(short).toEqual([])
})

test('앱의 크기는 DESIGN.md와 같다', () => {
  for (const [name, px] of Object.entries(SIZES)) expect([name, `${px}px`]).toEqual([name, token(name)])
})

test('글자 크기와 굵기는 DESIGN.md의 표와 같다', () => {
  for (const [name, type] of Object.entries(TYPE)) {
    const cells = doc
      .split('\n')
      .find((l) => l.startsWith(`| ${name} |`))!
      .split('|')
      .map((c) => c.trim())
    expect([name, `${type.fontSize}px`, type.fontWeight]).toEqual([name, cells[4], cells[5]])
    expect(type.lineHeight / type.fontSize).toBeCloseTo(Number(cells[6]), 1)
  }
})

test('두 언어로 적고 지난 시간을 줄여 쓴다', () => {
  const ko = translator('ko')
  expect(ko('spaces.count', { n: 3 })).toBe('워크트리 3')
  expect(translator('en')('status.need')).toBe('Needs you')
  const min = 60_000
  expect([0, 5 * min, 120 * min, 50 * 60 * min].map((d) => ago(ko, 0, d))).toEqual(['지금', '5분', '2시간', '2일'])
})

test('names who is waiting in one sentence with the right Korean particle', () => {
  const ko = translator('ko')
  expect(
    [['태오'], ['민준'], ['태오', '민준'], ['민준', '태오'], ['태오', '민재', '서하']].map((n) => asking(ko, n)),
  ).toEqual([
    '태오가 답을 기다려요',
    '민준이 답을 기다려요',
    '태오와 민준이 답을 기다려요',
    '민준과 태오가 답을 기다려요',
    '태오 외 2명이 답을 기다려요',
  ])
  // No particle after a name that does not end in Hangul.
  expect(asking(ko, ['Claude', 'Fix upload'])).toBe('Claude, Fix upload 답을 기다려요')
  expect(asking(translator('en'), ['Theo', 'Min'])).toBe('Theo and Min need your answer')
})

test('모든 반경, 그림자, 햅틱과 모션이 문서와 양방향으로 일치한다', () => {
  const values = Object.fromEntries([
    ...Object.entries(SIZES)
      .filter(([key]) => key.startsWith('radius.'))
      .map(([key, n]) => [key, n + 'px']),
    ...Object.entries(ELEVATION).map(([key, v]) => ['elevation.' + key, v]),
    ...Object.entries(HAPTICS).map(([key, v]) => ['haptic.' + key, v]),
    ...Object.entries(MOTION).map(([key, v]) => [
      'motion.' + key,
      typeof v === 'number' ? v + 'ms' : JSON.stringify(v),
    ]),
  ])
  const names = [...doc.matchAll(/^- \*\*((?:radius|elevation|motion|haptic)\.[^*]+)\*\*:/gm)]
  expect(values).toEqual(Object.fromEntries(names.map(([, name]) => [name, token(name!)])))
})
test('press, badges, code and nested corners', () => {
  expect(PRESS).toEqual({
    button: { opacity: 0.7 },
    surface: { scale: 0.97, inMs: 100, outMs: 160 },
    row: { releaseMs: 150 },
  })
  expect(BADGE).toEqual({ size: 20, ring: 2, from: 0.9, enterMs: 150 })
  for (const role of [TYPE.caption, TYPE.meta, TYPE.badge]) expect(role.fontVariant).toEqual(['tabular-nums'])
  expect(TYPE.code).toEqual({ fontSize: 13, lineHeight: 20, fontWeight: '400' })
  expect([concentricRadius(16, 4), concentricRadius(12, 16)]).toEqual([12, 0])
})

test('모든 스킨과 테마에서 상태 글자, 배지와 헤더의 대비가 4.5:1 이상이다', () => {
  for (const skin of SKINS)
    for (const theme of THEMES) {
      const colors = SKIN_PALETTES[skin][theme]
      const check = (inks: (keyof Palette)[], grounds: (keyof Palette)[]) => {
        for (const ink of inks)
          for (const ground of grounds)
            expect(
              contrastOf(colors[ink], colors[ground]),
              `${skin} ${theme} ${ink} on ${ground}`,
            ).toBeGreaterThanOrEqual(4.5)
      }
      check(
        ['strong', 'body', 'muted', 'accentText', 'need', 'work', 'done', 'idle'],
        ['deep', 'canvas', 'raised', 'card', 'control', 'needBg', 'needSoft'],
      )
      check(['badgeOn'], ['badgeFill', 'badgeWork', 'badgeDone'])
      check(['headOn', 'headMuted'], ['headBar', 'headField'])
    }
})
