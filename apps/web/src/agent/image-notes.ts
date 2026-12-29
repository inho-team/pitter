// Historical attribution: the earlier geometry and PNG implementation was ported from Orca
// 791edad3a27. See apps/web/NOTICE.md for the license.
type Point = { x: number; y: number }
type Size = { width: number; height: number }
export type Mark = Point & ({ kind: 'pin' } | ({ kind: 'box' } & Size))
export type Note = { number: number; mark: Mark; text: string }

function bounded(value: number, upper = 1, lower = 0) {
  return Math.max(lower, Math.min(upper, value))
}

function span(from: number, to: number) {
  const start = bounded(from)
  const end = bounded(to)
  return { start, origin: Math.min(start, end), length: Math.abs(end - start) }
}

export function markFromDrag(start: Point, end: Point, minSize = 0.01): Mark {
  const horizontal = span(start.x, end.x)
  const vertical = span(start.y, end.y)
  if (Math.max(horizontal.length, vertical.length) < minSize) {
    return { kind: 'pin', x: horizontal.start, y: vertical.start }
  }
  return { kind: 'box', x: horizontal.origin, y: vertical.origin, width: horizontal.length, height: vertical.length }
}

export function moveMark(mark: Mark, dx: number, dy: number): Mark {
  const extent = mark.kind === 'box' ? mark : { width: 0, height: 0 }
  const x = bounded(mark.x + dx, 1 - extent.width)
  const y = bounded(mark.y + dy, 1 - extent.height)
  return { ...mark, x, y }
}

function project(mark: Mark, width: number, height: number, radius: number) {
  const x = width * mark.x
  const y = height * mark.y
  const box = mark.kind === 'box' ? { width: width * mark.width, height: height * mark.height } : null
  const badge = {
    x: bounded(box ? x : x + 0.8 * radius, width - radius, radius),
    y: bounded(box ? y : y - 1.1 * radius, height - radius, radius),
  }
  return { x, y, box, badge }
}

export function badgePoint(mark: Mark, width: number, height: number, radius: number): Point {
  return project(mark, width, height, radius).badge
}

function scaled({ width, height }: Size, factor: number): Size {
  const pixels = (length: number) => Math.max(1, Math.round(length * factor))
  return { width: pixels(width), height: pixels(height) }
}

export function imageSize(width: number, height: number): Size {
  const longest = Math.max(width, height)
  return scaled({ width, height }, longest > 2000 ? 2000 / longest : 1)
}

function paintMarks(ctx: CanvasRenderingContext2D, { width, height }: Size, notes: readonly Note[]) {
  const unit = Math.max(width, height) / 1000
  const radius = Math.max(9, unit * 14)
  const blue = '#2f5bd3'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `600 ${Math.round(radius * 1.15)}px system-ui, sans-serif`

  for (const { mark, number } of notes) {
    const { x, y, box, badge } = project(mark, width, height, radius)
    ctx.lineWidth = Math.max(2, unit * 3)
    ctx.strokeStyle = blue
    if (box) {
      ctx.fillStyle = 'rgba(47, 91, 211, 0.16)'
      ctx.fillRect(x, y, box.width, box.height)
      ctx.strokeRect(x, y, box.width, box.height)
    } else {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(badge.x, badge.y)
      ctx.stroke()
    }

    ctx.beginPath()
    ctx.arc(badge.x, badge.y, radius, 0, 2 * Math.PI)
    ctx.fillStyle = blue
    ctx.fill()
    ctx.lineWidth = Math.max(2, unit * 2.5)
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.fillText(String(number), badge.x, badge.y + 0.05 * radius)
  }
}

function encodePng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((png) => {
      if (png) resolve(png)
      else reject(new Error('The marked image could not be encoded.'))
    }, 'image/png')
  })
}

const maxPngBytes = 3.75 * 1024 * 1024

export async function drawNotes(source: ImageBitmapSource, sourceSize: Size, notes: readonly Note[]): Promise<Blob> {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas drawing is unavailable.')

  let size = imageSize(sourceSize.width, sourceSize.height)
  try {
    // Resize from the original each time so the badge stays legible after a retry.
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt > 0) size = scaled(size, 0.75)
      canvas.width = size.width
      canvas.height = size.height
      const bitmap = await createImageBitmap(source, {
        resizeWidth: size.width,
        resizeHeight: size.height,
        resizeQuality: 'high',
      })
      try {
        ctx.drawImage(bitmap, 0, 0)
      } finally {
        bitmap.close()
      }
      paintMarks(ctx, size, notes)
      const png = await encodePng(canvas)
      if (png.size <= maxPngBytes) return png
    }
    throw new Error('The marked image is too large to send.')
  } finally {
    canvas.width = canvas.height = 0
  }
}

export function nextImageName(name: string, files: File[]) {
  const base = Array.from(
    name
      .replace(/[\r\n/\\]/g, ' ')
      .replace(/\.[^.]+$/, '')
      .replace(/-notes(?:-\d+)?$/, '') || 'image',
  )
    .slice(0, 48)
    .join('')
  const taken = new Set([name, ...files.map((f) => f.name)])
  let index = 1
  while (true) {
    const candidate = base + '-notes' + (index === 1 ? '' : '-' + index) + '.png'
    if (!taken.has(candidate)) return candidate
    index++
  }
}

export function lastNumber(draft: string) {
  let found = false,
    max = 0
  for (const line of draft.split(/\r?\n/)) {
    const match = found && /^(\d{1,6})\. /.exec(line)
    if (match) max = Math.max(max, Number(match[1]))
    else found = /^Notes on .+ \(numbered marks in the attached image\):$/.test(line)
  }
  return max
}

export function notesText(name: string, notes: Note[], coordinates = false) {
  const percent = (v: number) => Number((v * 100).toFixed(4)) + '%'
  return [
    'Notes on ' +
      name.replace(/[\r\n]+/g, ' ') +
      ' (' +
      (coordinates ? 'positions from top left' : 'numbered marks in the attached image') +
      '):',
    ...notes.map(({ number, mark: m, text }) => {
      const location =
        '[' +
        m.kind +
        ' x=' +
        percent(m.x) +
        ', y=' +
        percent(m.y) +
        (m.kind === 'box' ? ', width=' + percent(m.width) + ', height=' + percent(m.height) : '') +
        '] '
      return number + '. ' + (coordinates ? location : '') + text.trim().replace(/\r?\n/g, ' ')
    }),
  ].join('\n')
}
