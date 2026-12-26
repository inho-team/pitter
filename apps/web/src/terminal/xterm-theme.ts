import { terminalPalettes, type PitterSettings, type TerminalColors } from '@pitter/protocol'
import type { ITheme } from '@xterm/xterm'

export function xtermTheme(el: boolean | Element): ITheme {
  const light = typeof el === 'boolean' ? el : el.ownerDocument.documentElement.classList.contains('light')
  return {
    ...terminalPalettes[light ? 'Builtin Tango Light' : 'Ghostty Default Style Dark'],
    overviewRulerBorder: '#00000000',
  }
}

export function terminalPalette(s: PitterSettings, lightSlot: boolean) {
  const name = lightSlot ? s.terminalThemeLight : s.terminalThemeDark
  const id = lightSlot ? s.terminalCustomLight : s.terminalCustomDark
  const custom = s.terminalCustomThemes.find((c) => c.id === id)
  const base: TerminalColors = custom?.terminal ?? (name === 'default' ? {} : terminalPalettes[name])
  const colors = { ...base, ...(lightSlot ? s.terminalColorOverridesLight : s.terminalColorOverrides) }
  return { colors, backgroundOpacity: s.terminalBackgroundOpacity, cursorOpacity: s.terminalCursorOpacity }
}

export function renderTheme(el: Element, palette: ReturnType<typeof terminalPalette>): ITheme {
  const { colors, cursorOpacity, backgroundOpacity } = palette
  const theme: ITheme = { ...xtermTheme(el), ...colors }
  if (cursorOpacity < 100 && theme.cursor && /^#[0-9a-f]{6}$/i.test(theme.cursor))
    theme.cursor += Math.round((cursorOpacity * 255) / 100)
      .toString(16)
      .padStart(2, '0')
  // Avoids painting the background color twice on the outer margin and the body.
  if (backgroundOpacity < 100 && theme.background) theme.background = theme.background.slice(0, 7) + '00'
  return theme
}
