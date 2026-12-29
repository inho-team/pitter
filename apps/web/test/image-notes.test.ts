import { test, expect } from 'vitest'
import {
  badgePoint,
  imageSize,
  lastNumber,
  markFromDrag,
  moveMark,
  nextImageName,
  notesText,
} from '../src/agent/image-notes.js'

test('keeps the mark inside the image regardless of the corner order or how far it moved off screen', () => {
  const mark = markFromDrag({ x: 1.2, y: 0.75 }, { x: 0.5, y: 0.25 })
  expect(mark).toEqual({ kind: 'box', x: 0.5, y: 0.25, width: 0.5, height: 0.5 })
  expect(moveMark(mark, -1, 1)).toEqual({ ...mark, x: 0, y: 0.5 })
  const pin = markFromDrag({ x: 1, y: 0 }, { x: 0.999, y: 0.004 })
  expect(pin).toEqual({ kind: 'pin', x: 1, y: 0 })
  expect(badgePoint(pin, 100, 80, 10)).toEqual({ x: 90, y: 10 })
})
test('shrinks only large images, and the note copy does not clash with existing file names', () => {
  expect(imageSize(4000, 2000)).toEqual({ width: 2000, height: 1000 })
  expect(imageSize(600, 960)).toEqual({ width: 600, height: 960 })
  expect(nextImageName('mockup-notes.png', [new File([], 'mockup-notes-2.png')])).toBe('mockup-notes-3.png')
})
test('tells ordinary lists in the draft from note numbers, and includes positions when copying', () => {
  const notes = [{ number: 3, text: 'check\nneeded', mark: markFromDrag({ x: 0.1, y: 0.25 }, { x: 0.3, y: 0.75 }) }]
  const text = notesText('mockup.png', notes)
  expect(text).toContain('3. check needed')
  expect(lastNumber('9. list\n' + text + '\n\n7. list')).toBe(3)
  expect(notesText('mockup.png', notes, true)).toContain('[box x=10%, y=25%, width=20%, height=50%]')
})

test('clips before testing drag distance and keeps a one-axis drag at the threshold', () => {
  expect(markFromDrag({ x: 1.5, y: 0.45 }, { x: 0.999, y: 0.451 })).toEqual({ kind: 'pin', x: 1, y: 0.45 })
  const line = markFromDrag({ x: 0.01, y: 1 }, { x: 0, y: 1 })
  expect(line).toEqual({ kind: 'box', x: 0, y: 1, width: 0.01, height: 0 })
  expect(moveMark(line, 1, -2)).toEqual({ ...line, x: 0.99, y: 0 })
})

test('projects pins above and to the right of the tip, and boxes at their first visible corner', () => {
  const center = { x: 0.5, y: 0.5 }
  expect(badgePoint({ kind: 'pin', ...center }, 400, 200, 10)).toEqual({ x: 208, y: 89 })
  expect(badgePoint({ kind: 'box', ...center, width: 0.2, height: 0.4 }, 400, 200, 10)).toEqual({ x: 200, y: 100 })
  expect(imageSize(1, 6000)).toEqual({ width: 1, height: 2000 })
})
