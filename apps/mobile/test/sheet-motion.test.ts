import { expect, test } from 'vitest'
import { canDrag, detentHeights, projectedRelease, releaseHeight, rubberBand } from '../src/ui/sheet-motion'
test('detents fit measured content and the top safe area', () => {
  expect(detentHeights(800, 32, 260)).toEqual({ medium: 400, large: 760, 'content-fit': 260 })
  expect(detentHeights(800, 32, 900)['content-fit']).toBe(760)
})
test('projection snaps to a neighbor or closes by distance or velocity', () => {
  const stops = [400, 760]
  expect(projectedRelease(60, 700)).toBe(200)
  expect(releaseHeight(760, 60, 700, stops)).toBe(400)
  expect(releaseHeight(400, -20, -900, stops)).toBe(760)
  expect(releaseHeight(400, 120, 0, stops)).toBe(400)
  expect(releaseHeight(400, 201, 0, stops)).toBe(0)
  expect(releaseHeight(760, 12, 1300, [760])).toBe(0)
})
test('resistance increases and overshoot stays bounded', () => {
  const values = [0, 1, 20, 100, 2000].map(rubberBand)
  expect(values[0]).toBe(0)
  expect(values[4]).toBeLessThan(64)
  for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThan(values[i - 1]!)
})
test('large content keeps upward scroll and gestures away from the top', () => {
  expect(canDrag(10, true, 50)).toBe(false)
  expect(canDrag(0, true, -10)).toBe(false)
  expect(canDrag(0, true, 20)).toBe(true)
  expect(canDrag(0, false, -20)).toBe(true)
})
