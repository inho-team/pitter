import { expect, it } from 'vitest'
import { terminalPaletteNames, terminalPalettes } from '../src/terminal-palettes.js'

it('keeps saved theme names in picker order', () => {
  expect(terminalPaletteNames).toEqual([
    'Ghostty Default Style Dark',
    'Builtin Tango Light',
    'Dracula',
    'One Dark',
    'Nord',
    'Monokai',
    'Tokyo Night',
    'Gruvbox Dark',
    'Catppuccin Mocha',
    'Solarized Dark',
    'Material Dark',
    'Ayu Dark',
    'Nightfox',
    'Kanagawa',
    'Rose Pine',
    'Everforest Dark',
    'Palenight',
    'Horizon Dark',
    'Night Owl',
    'Slatewave',
    'Solarized Light',
    'One Light',
    'Catppuccin Latte',
    'GitHub Light',
    'Rose Pine Dawn',
    'Gruvbox Light',
    'Tokyo Night Light',
    'Everforest Light',
    'Tango Dark',
    'Homebrew',
    'Snazzy',
  ])
})

it.each(terminalPaletteNames)('provides all terminal colors for %s', (name) => {
  const theme = terminalPalettes[name]
  expect(Object.keys(theme).sort()).toEqual([
    'background',
    'black',
    'blue',
    'brightBlack',
    'brightBlue',
    'brightCyan',
    'brightGreen',
    'brightMagenta',
    'brightRed',
    'brightWhite',
    'brightYellow',
    'cursor',
    'cursorAccent',
    'cyan',
    'foreground',
    'green',
    'magenta',
    'red',
    'selectionBackground',
    'selectionForeground',
    'white',
    'yellow',
  ])
  for (const color of Object.values(theme)) expect(color).toMatch(/^#[0-9a-f]{6}$/)
})

it('maps both ANSI banks to their xterm names', () => {
  expect(terminalPalettes['Ghostty Default Style Dark']).toMatchObject({
    background: '#282c34',
    foreground: '#ffffff',
    cursor: '#ffffff',
    cursorAccent: '#282c34',
    black: '#1d1f21',
    red: '#cc6666',
    green: '#b5bd68',
    yellow: '#f0c674',
    blue: '#81a2be',
    magenta: '#b294bb',
    cyan: '#8abeb7',
    white: '#c5c8c6',
    brightBlack: '#666666',
    brightRed: '#d54e53',
    brightGreen: '#b9ca4a',
    brightYellow: '#e7c547',
    brightBlue: '#7aa6da',
    brightMagenta: '#c397d8',
    brightCyan: '#70c0b1',
    brightWhite: '#eaeaea',
  })
})
