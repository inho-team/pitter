import xterm from '@xterm/headless'
import { expect, test } from 'vitest'
import { Screen } from '../src/screen.js'

const SIZE = { cols: 40, rows: 10 }

/** Draws the snapshot in a terminal that could hold far more rows, as the largest scrollback setting does. */
async function restore(data: string) {
  const screen = new Screen(SIZE.cols, SIZE.rows)
  screen.write(Buffer.from(data))
  const { serialized } = await screen.snapshot()
  const term = new xterm.Terminal({ ...SIZE, scrollback: 50_000, allowProposedApi: true })
  await new Promise<void>((resolve) => term.write(serialized, resolve))
  screen.dispose()
  return { serialized, term }
}

// The web app takes an idle terminal off the page only when a snapshot can bring all of it back. Its limit (SNAPSHOT_ROWS
// in apps/web/src/terminal/parked-terminal.ts) has to change together with the first number here.
test('a snapshot restores 5,000 rows above the screen and nothing older', async () => {
  const lines = Array.from({ length: 6000 }, (_, i) => `line ${i}`)
  const { term } = await restore(lines.join('\r\n') + '\r\nuser@host % ')
  const { active } = term.buffer
  expect(active.baseY).toBe(5000)
  expect(active.getLine(0)!.translateToString(true)).toBe('line 991')
  expect(active.getLine(active.baseY + SIZE.rows - 1)!.translateToString(true)).toBe('user@host % ')
  expect([active.cursorX, active.cursorY]).toEqual([12, 9])
  term.dispose()
})

test('a snapshot restores colors, input modes and the alternate screen', async () => {
  const { term } = await restore('\x1b[31mred\x1b[0m\x1b[?2004h\x1b[?1h\x1b[?1000h\x1b[?1049h\x1b[3;5Hmenu')
  expect(term.buffer.active.type).toBe('alternate')
  expect(term.buffer.active.getLine(2)!.translateToString(true)).toBe('    menu')
  expect(term.buffer.normal.getLine(0)!.getCell(0)!.getFgColor()).toBe(1)
  expect(term.modes).toMatchObject({
    bracketedPasteMode: true,
    applicationCursorKeysMode: true,
    mouseTrackingMode: 'vt200',
  })
  term.dispose()
})

test('a snapshot leaves out links, the cursor shape, a hidden cursor, margins and changed colors', async () => {
  const sent = ['\x1b]8;;https://example.com\x07', '\x1b[5 q', '\x1b[?25l', '\x1b[2;5r', '\x1b]11;#102030\x07']
  const { serialized, term } = await restore(sent.join('') + 'site\x1b]8;;\x07')
  expect(serialized).toContain('site')
  for (const sequence of sent) expect(serialized).not.toContain(sequence)
  term.dispose()
})
