// Historical Orca (MIT) drawing attribution is in packages/core-runtime/PORTS.md.
export type Point = { x: number; y: number }
export type Box = Point & { width: number; height: number }
export type Shape = { id: number; color: string } & (
  | { kind: 'pen' | 'highlight'; points: Point[]; width: number }
  | { kind: 'arrow' | 'rect' | 'ellipse'; from: Point; to: Point; width: number }
  | { kind: 'text'; at: Point; text: string; size: number }
)
type TextShape = Extract<Shape, { kind: 'text' }>
export type Drag = Exclude<Shape, TextShape>
export type Tool = Shape['kind'] | 'eraser'
export const TOOLS: Tool[] = ['pen', 'highlight', 'arrow', 'rect', 'ellipse', 'text', 'eraser']
export const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#111827', '#ffffff']
export const WIDTHS = [2, 4, 8]
export const TEXT_SIZES = [14, 18, 24, 32, 48]
export const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
export type Measure = (s: TextShape) => Box | undefined
type Stroke = { pointer: number; shape: Drag }
type Erasure = { pointer: number; start: Point; last: Point; dragging: boolean; erased: ReadonlySet<number> }
export type Drawing = { shapes: Shape[]; past: Shape[][]; future: Shape[][]; hold?: Stroke | Erasure }
export const EMPTY: Drawing = { shapes: [], past: [], future: [] }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const thickness = (s: Drag) => (s.kind === 'highlight' ? s.width * 4 : s.width)
const rectangle = (a: Point, b: Point) => [a, { x: a.x, y: b.y }, b, { x: b.x, y: a.y }, a]

// A stroke has a single geometry for rendering and erasing, including arrowheads.
function strokes(s: Drag): Point[][] {
  if ('points' in s) return [s.points]
  const { from: a, to: b } = s
  const dx = b.x - a.x,
    dy = b.y - a.y
  if (s.kind === 'rect') return [rectangle(a, b)]
  if (s.kind === 'ellipse') {
    const steps = Math.min(512, Math.max(32, Math.ceil(Math.sqrt(distance(a, b)) * 4)))
    return [
      Array.from({ length: steps + 1 }, (_, i) => {
        const angle = (i * 2 * Math.PI) / steps
        return { x: a.x + (dx * (1 + Math.cos(angle))) / 2, y: a.y + (dy * (1 + Math.sin(angle))) / 2 }
      }),
    ]
  }
  const direction = Math.atan2(dy, dx)
  const length = Math.min(distance(a, b) * 0.5, 8 + s.width * 2)
  const tip = (offset: number) => ({
    x: b.x - length * Math.cos(direction + offset),
    y: b.y - length * Math.sin(direction + offset),
  })
  return [
    [a, b],
    [tip(-0.49), b, tip(0.49)],
  ]
}
function lettering(ctx: CanvasRenderingContext2D, s: TextShape) {
  ctx.font = s.size + 'px ' + FONT
  ctx.textBaseline = 'top'
  return s.text.split(/\r?\n/)
}
export function textBox(ctx: CanvasRenderingContext2D, s: TextShape): Box {
  ctx.save()
  const lines = lettering(ctx, s)
  const width = lines.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0)
  ctx.restore()
  return { ...s.at, width, height: s.size * 1.25 * lines.length }
}
export function draw(ctx: CanvasRenderingContext2D, shapes: readonly Shape[]) {
  for (const s of shapes) {
    ctx.save()
    ctx.strokeStyle = ctx.fillStyle = s.color
    if (s.kind === 'text') {
      lettering(ctx, s).forEach((line, i) => ctx.fillText(line, s.at.x, s.at.y + s.size * 1.25 * i))
    } else {
      ctx.lineWidth = thickness(s)
      ctx.lineCap = ctx.lineJoin = 'round'
      if (s.kind === 'highlight') ctx.globalAlpha = 0.34
      ctx.beginPath()
      for (const points of strokes(s)) {
        const first = points[0]
        if (!first) continue
        ctx.moveTo(first.x, first.y)
        for (const point of points) ctx.lineTo(point.x, point.y)
      }
      ctx.stroke()
    }
    ctx.restore()
  }
}
export function compose(image: HTMLImageElement, size: { width: number; height: number }, shapes: Shape[]): string {
  const { naturalWidth: w, naturalHeight: h } = image
  if (!w || !h || !(size.width > 0 && size.height > 0)) return ''
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.drawImage(image, 0, 0)
  context.scale(w / size.width, h / size.height)
  draw(context, shapes)
  const png = canvas.toDataURL('image/png')
  return png.startsWith('data:image/png;base64,') ? png.slice(png.indexOf(',') + 1) : ''
}

function separation(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const length = dx * dx + dy * dy
  if (!length) return distance(p, a)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}
function side(a: Point, b: Point, p: Point) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
}
function intersects(a: Point, b: Point, c: Point, d: Point, r: number) {
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true
  return separation(c, a, b) <= r || separation(d, a, b) <= r || separation(a, c, d) <= r || separation(b, c, d) <= r
}
function hit(shape: Shape, a: Point, b: Point, measure: Measure) {
  if (shape.kind === 'text') {
    const box = measure(shape)
    if (!box) return false
    const end = { x: box.x + box.width, y: box.y + box.height }
    if (a.x >= box.x && a.y >= box.y && a.x <= end.x && a.y <= end.y) return true
    return touches(rectangle(box, end), a, b, 0)
  }
  return strokes(shape).some((line) => touches(line, a, b, 5 + thickness(shape) / 2))
}
function touches(line: Point[], a: Point, b: Point, r: number) {
  return line.some((p, i) => (i === 0 ? separation(p, a, b) <= r : intersects(a, b, line[i - 1]!, p, r)))
}

function commit(d: Drawing, shapes: Shape[]): Drawing {
  return { past: [...d.past.slice(-99), d.shapes], shapes, future: [] }
}
export function add(d: Drawing, s: Shape) {
  return commit(d, d.shapes.concat(s))
}
export function clear(d: Drawing) {
  return d.shapes.length ? commit(d, []) : d
}
function rest(d: Drawing): Drawing {
  return { shapes: d.shapes, past: d.past, future: d.future }
}
export function undo(d: Drawing): Drawing {
  if (d.hold) return rest(d)
  const shapes = d.past.at(-1)
  return shapes ? { shapes, past: d.past.slice(0, -1), future: d.future.concat([d.shapes]) } : d
}
export function redo(d: Drawing): Drawing {
  if (d.hold) return rest(d)
  const shapes = d.future.at(-1)
  return shapes ? { shapes, past: d.past.concat([d.shapes]), future: d.future.slice(0, -1) } : d
}
export function visible({ shapes, hold }: Drawing) {
  return hold && 'erased' in hold ? shapes.filter((s) => !hold.erased.has(s.id)) : shapes
}
export function press(d: Drawing, pointer: number, what: Drag | Point, measure: Measure): Drawing {
  if (d.hold) return d
  if ('kind' in what) return { ...d, hold: { pointer, shape: what } }
  const top = d.shapes.findLast((s) => hit(s, what, what, measure))
  return { ...d, hold: { pointer, start: what, last: what, dragging: false, erased: new Set(top ? [top.id] : []) } }
}
export function move(d: Drawing, pointer: number, to: Point, measure: Measure): Drawing {
  const h = d.hold
  if (!h || h.pointer !== pointer) return d
  if ('shape' in h) {
    const s = h.shape
    const shape = 'points' in s ? { ...s, points: s.points.concat(to) } : { ...s, to }
    return { ...d, hold: { pointer, shape } }
  }
  if (!h.dragging && distance(to, h.start) < 3) return d
  const erased = new Set(h.erased)
  for (const s of d.shapes) if (!erased.has(s.id) && hit(s, h.last, to, measure)) erased.add(s.id)
  return { ...d, hold: { ...h, dragging: true, last: to, erased } }
}
export function release(d: Drawing, pointer: number): Drawing {
  const h = d.hold
  if (!h || h.pointer !== pointer) return d
  if ('erased' in h) return h.erased.size ? commit(d, visible(d)) : rest(d)
  const s = h.shape
  if ('points' in s) return s.points.length ? add(d, s) : rest(d)
  const valid = s.kind === 'arrow' ? distance(s.from, s.to) > 0 : s.from.x !== s.to.x && s.from.y !== s.to.y
  return valid ? add(d, s) : rest(d)
}
export function cancel(d: Drawing, pointer: number) {
  return d.hold?.pointer === pointer ? rest(d) : d
}
