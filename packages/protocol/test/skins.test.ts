import { expect, test } from 'vitest'
import { contrastOf, deriveSkin, readableColor, skinPalette, SKIN_COLORS, SKINS, storedSkin } from '../src/skins.js'

test('preserves the original body, navigation and accent colors in both themes', () => {
  const rows = SKINS.flatMap((skin) =>
    (['dark', 'light'] as const).map((theme) => {
      const c = SKIN_COLORS[skin][theme]
      return [
        skin,
        theme,
        c.deep,
        c.canvas,
        c.raised,
        c.card,
        c.control,
        c.lineSubtle,
        c.lineControl,
        c.strong,
        c.body,
        c.muted,
        c.accentFill,
        c.accentOn,
        c.accentText,
        c.brandBar,
        c.brandSide,
        c.brandSelected,
        c.brandOn,
        c.brandInk,
        c.brandMuted,
      ].join(' ')
    }),
  )
  expect(rows).toMatchInlineSnapshot(`
    [
      "pitter dark #0d1320 #111827 #172033 #1c2639 #29354b #2a3549 #77839a #fff8ef #d8dbe2 #a3abba #f07454 #111827 #ffcfae #2a1a14 #1c1512 #3a241c #ffffff #f5e9e4 #d3b9ae",
      "pitter light #ffffff #ffffff #ffffff #ffffff #eef0f3 #e2e5e9 #808691 #111827 #333b4a #5c6372 #f07454 #111827 #9c4a16 #ffffff #fff1ec #ffcebe #111827 #20191a #6b4436",
      "navy dark #0d1320 #111827 #172033 #1c2639 #29354b #2a3549 #77839a #fff8ef #d8dbe2 #a3abba #f07454 #111827 #ffcfae #111827 #1b2840 #394f73 #ffffff #f5f8ff #c0cbdf",
      "navy light #ffffff #ffffff #ffffff #ffffff #eef0f3 #e2e5e9 #808691 #111827 #333b4a #5c6372 #f07454 #111827 #9c4a16 #111827 #1b2840 #394f73 #ffffff #f5f8ff #c0cbdf",
      "purple dark #0d1320 #111827 #172033 #1c2639 #29354b #2a3549 #77839a #fff8ef #d8dbe2 #a3abba #b98ad6 #111827 #e4c8ee #39164b #4a205e #744192 #ffffff #fcf5ff #e4c8ee",
      "purple light #ffffff #ffffff #ffffff #ffffff #eef0f3 #e2e5e9 #808691 #111827 #333b4a #5c6372 #744192 #ffffff #744192 #39164b #4a205e #744192 #ffffff #fcf5ff #e4c8ee",
      "white dark #0d1320 #111827 #172033 #1c2639 #29354b #2a3549 #77839a #fff8ef #d8dbe2 #a3abba #f07454 #111827 #ffcfae #ffffff #ffffff #e1e5ec #111827 #171b24 #515968",
      "white light #ffffff #ffffff #ffffff #ffffff #eef0f3 #e2e5e9 #808691 #111827 #333b4a #5c6372 #f07454 #111827 #9c4a16 #ffffff #ffffff #e1e5ec #111827 #171b24 #515968",
      "black dark #0d1320 #111827 #172033 #1c2639 #29354b #2a3549 #77839a #fff8ef #d8dbe2 #a3abba #f07454 #111827 #ffcfae #000000 #101010 #3a3a3a #ffffff #f5f5f5 #c2c2c2",
      "black light #ffffff #ffffff #ffffff #ffffff #eef0f3 #e2e5e9 #808691 #111827 #333b4a #5c6372 #f07454 #111827 #9c4a16 #000000 #101010 #3a3a3a #ffffff #f5f5f5 #c2c2c2",
      "blue dark #0d1320 #111827 #172033 #1c2639 #29354b #2a3549 #77839a #fff8ef #d8dbe2 #a3abba #6fa0f2 #111827 #b9d3ff #1047ac #1756ba #326dd0 #ffffff #ffffff #e0edff",
      "blue light #ffffff #ffffff #ffffff #ffffff #eef0f3 #e2e5e9 #808691 #111827 #333b4a #5c6372 #1756ba #ffffff #1756ba #1047ac #1756ba #326dd0 #ffffff #ffffff #e0edff",
    ]
  `)
})

test('maps saved names and keeps the default', () => {
  expect(['graphite', 'plum', 'sea', null].map(storedSkin)).toEqual(['black', 'purple', 'blue', 'pitter'])
})

test('adjusts the foreground against the worst surface, without rounding up a near miss', () => {
  for (const grounds of [
    ['#ffffff', '#ededed'],
    ['#0d1320', '#29354b'],
  ]) {
    for (const minimum of [3, 4.5]) {
      const ink = readableColor(grounds[0]!, grounds, minimum)
      for (const ground of grounds) expect(contrastOf(ink, ground)).toBeGreaterThanOrEqual(minimum)
      expect(readableColor(ink, grounds, minimum)).toBe(ink)
    }
  }
  expect(() => readableColor('#888888', ['#444444', '#aaaaaa'])).toThrow(RangeError)
})

test('a changed palette propagates to surfaces and low-contrast accent text', () => {
  const palette = skinPalette('navy', 'dark')
  const changed = deriveSkin({ ...palette, bg: '#121927', accent: '#121927' })
  for (const key of ['canvas', 'card', 'control', 'raised', 'lineSubtle'] as const)
    expect(changed[key]).not.toBe(SKIN_COLORS.navy.dark[key])
  expect(contrastOf(changed.accentText, changed.control)).toBeGreaterThanOrEqual(4.5)
})
