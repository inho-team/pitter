// Historical Orca (MIT) cursor attribution is in packages/core-runtime/PORTS.md.
export type CursorPoint = { x: number; y: number }
export type CursorBounds = { width: number; height: number }
export type CursorPath = {
  start: CursorPoint
  segments: { c1: CursorPoint; c2: CursorPoint; end: CursorPoint }[]
  arc: boolean
}
export const CURSOR_REST_HEADING_DEG = -44
export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
function mix(a: CursorPoint, b: CursorPoint, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

// Bend toward the center of the layer. The convex hull of the control points
// keeps every intermediate position inside it.
export function planCursorPath(start: CursorPoint, end: CursorPoint, bounds: CursorBounds) {
  const dx = end.x - start.x,
    dy = end.y - start.y
  const distance = Math.hypot(dx, dy)
  const middle = mix(start, end, 0.5)
  const side = dx * (bounds.height / 2 - middle.y) - dy * (bounds.width / 2 - middle.x)
  const bend = distance > 70 ? (side >= 0 ? 1 : -1) * Math.min(0.13, 72 / distance) : 0
  function control(t: number) {
    const p = mix(start, end, t)
    return { x: clamp(p.x - dy * bend, 0, bounds.width), y: clamp(p.y + dx * bend, 0, bounds.height) }
  }
  const path: CursorPath = { start, segments: [{ c1: control(1 / 3), c2: control(2 / 3), end }], arc: bend !== 0 }
  return { path, response: clamp(0.19 + Math.sqrt(distance) * 0.009, 0.19, 0.61) }
}
export function samplePath(path: CursorPath, progress: number) {
  const offset = clamp(progress, 0, 1) * path.segments.length
  const i = Math.min(Math.floor(offset), path.segments.length - 1)
  const segment = path.segments[i]
  if (!segment) return { point: path.start, heading: CURSOR_REST_HEADING_DEG }
  const t = offset - i
  const origin = path.segments[i - 1]?.end ?? path.start
  const a = mix(origin, segment.c1, t),
    b = mix(segment.c1, segment.c2, t),
    c = mix(segment.c2, segment.end, t)
  const left = mix(a, b, t),
    right = mix(b, c, t)
  return { point: mix(left, right, t), heading: (Math.atan2(right.y - left.y, right.x - left.x) * 180) / Math.PI }
}
export function projectedProgress(point: CursorPoint, start: CursorPoint, end: CursorPoint) {
  const x = end.x - start.x,
    y = end.y - start.y
  const length = x * x + y * y
  return length ? clamp(((point.x - start.x) * x + (point.y - start.y) * y) / length, 0, 1) : 1
}
