import { test, expect, vi } from 'vitest'
import { resolveTerminalJisYenInput } from '../src/terminal/terminal-keys.js'
import { stripTerminalSelectionGutter } from '../src/terminal/terminal-quote.js'
import { attachTerminalMouseWheelMultiplier } from '../src/terminal/wheel.js'
test('copying removes only the common margin and keeps blank lines and relative code indentation', () => {
  expect(stripTerminalSelectionGutter('   test\r\n \r\n     next')).toBe('test\r\n\r\n  next')
  expect(stripTerminalSelectionGutter('first\n  second')).toBe('first\n  second')
  expect(stripTerminalSelectionGutter('  \n ')).toBe('  \n ')
})
test('handles only the real yen key on a Mac JIS keyboard and leaves composition and modifier keys alone', () => {
  const e = {
    type: 'keydown',
    key: '¥',
    code: 'IntlYen',
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
  }
  const opts = { isMac: true, enabled: true }
  expect(resolveTerminalJisYenInput(e, opts)).toEqual({ type: 'input', data: '\\' })
  expect(resolveTerminalJisYenInput({ ...e, type: 'keyup' }, opts)).toEqual({ type: 'suppress' })
  for (const update of [
    { keyCode: 229 },
    { code: 'KeyY' },
    { altKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { metaKey: true },
  ]) {
    expect(resolveTerminalJisYenInput({ ...e, ...update }, opts)).toBeNull()
  }
  expect(resolveTerminalJisYenInput(e, { ...opts, enabled: false })).toBeNull()
  expect(resolveTerminalJisYenInput(e, { ...opts, isMac: false })).toBeNull()
})
test('multiplies wheel steps only in terminals with mouse reporting on, and does not amplify replayed events again', async () => {
  const element = document.createElement('div')
  element.classList.add('enable-mouse-events')
  let handle!: (e: WheelEvent) => boolean
  const modes: { mouseTrackingMode: 'none' | 'vt200' } = { mouseTrackingMode: 'none' }
  attachTerminalMouseWheelMultiplier(
    {
      element,
      rows: 20,
      modes,
      attachCustomWheelEventHandler: (fn) => {
        handle = fn
      },
    },
    { getTuiMouseWheelMultiplier: () => 3 },
  )
  const wheel = (shiftKey = false) => new WheelEvent('wheel', { deltaY: 1, deltaMode: 1, shiftKey })
  expect(handle(wheel())).toBe(true)
  modes.mouseTrackingMode = 'vt200'
  expect(handle(wheel(true))).toBe(true)
  const reports = vi.fn((e: WheelEvent) => handle(e))
  element.addEventListener('wheel', reports)
  expect(handle(wheel())).toBe(false)
  await Promise.resolve()
  expect(reports).toHaveBeenCalledTimes(3)
  expect(reports).toHaveReturnedWith(true)
})

import { resolveTerminalLigaturesEnabled } from '../src/terminal/font-features.js'
test('automatic ligatures check only the first font, and a user setting takes priority', () => {
  expect(resolveTerminalLigaturesEnabled('auto', '"JetBrainsMono NF", monospace')).toBe(true)
  expect(resolveTerminalLigaturesEnabled('auto', 'Menlo, "Fira Code"')).toBe(false)
  expect(resolveTerminalLigaturesEnabled('on', 'Menlo')).toBe(true)
  expect(resolveTerminalLigaturesEnabled('off', 'Fira Code')).toBe(false)
})

import {
  createTerminalTuiMouseWheelDistanceState,
  resolveTerminalTuiMouseWheelReportCount,
} from '../src/terminal/wheel.js'

test('trackpad pixels accumulate per direction and stay continuous across a legacy wheel notch', () => {
  const distance = createTerminalTuiMouseWheelDistanceState()
  const scroll = (deltaY: number, timeStamp: number, wheelDeltaY?: number) =>
    resolveTerminalTuiMouseWheelReportCount({ deltaY, timeStamp, wheelDeltaY }, 3, distance, { cellHeight: 20 })
  expect([scroll(12, 0), scroll(-10, 10), scroll(-10, 20), scroll(-40, 30, 120)]).toEqual([0, 0, 1, 2])
  expect(scroll(-40, 400, 120)).toBe(7)
})

test('wheel notches accelerate only in a sustained burst and reset on reversal or a pause', () => {
  const distance = createTerminalTuiMouseWheelDistanceState()
  const scroll = (timeStamp: number, deltaY = 1) =>
    resolveTerminalTuiMouseWheelReportCount({ deltaY, timeStamp, deltaMode: 1 }, 3, distance)
  expect([scroll(0), scroll(10), scroll(20), scroll(30), scroll(40), scroll(50, -1), scroll(120, -1)]).toEqual([
    3, 5, 7, 10, 12, 3, 3,
  ])
})

test('a replacement terminal never receives a queued report or partial row from the previous target', async () => {
  const target = () => {
    const element = document.createElement('div')
    element.classList.add('enable-mouse-events')
    return element
  }
  let handle!: (event: WheelEvent) => boolean
  const pane = {
    element: target(),
    rows: 20,
    modes: { mouseTrackingMode: 'vt200' as const },
    attachCustomWheelEventHandler(fn: typeof handle) {
      handle = fn
    },
  }
  const emitted = vi.fn()
  pane.element.addEventListener('wheel', emitted)
  attachTerminalMouseWheelMultiplier(pane)
  handle(new WheelEvent('wheel', { deltaY: 24 }))
  pane.element = target()
  pane.element.addEventListener('wheel', emitted)
  handle(new WheelEvent('wheel', { deltaY: 8 }))
  await Promise.resolve()
  expect(emitted).not.toHaveBeenCalled()
})
