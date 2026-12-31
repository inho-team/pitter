import * as z from 'zod'

const time = z.number().nonnegative()
const token = z.object({
  word: z.string(),
  start: time.nullish(),
  end: time.nullish(),
  score: z.number().optional(),
  speaker: z.string().min(1).optional(),
})
const segment = z.object({ start: time, end: time, speaker: z.string().min(1) }).refine((s) => s.end >= s.start)
const alignment = z.object({ id: z.string(), words: z.array(token), speakerSegments: z.array(segment).default([]) })
type Token = z.infer<typeof token>
type Span = { start: number; end: number }
type Word = Token & Span & { interpolated?: true }
type Segment = z.infer<typeof segment>

export function interpolateWords(words: Token[]): Word[] {
  const times = words.flatMap((w) => [w.start, w.end])
  // Adjacent end/start anchors share a token boundary.
  const boundary = (i: number) => Math.ceil(i / 2)
  for (let i = 0; i < times.length;) {
    if (times[i] != null) {
      i++
      continue
    }
    const from = i - 1
    while (i < times.length && times[i] == null) i++
    const left = times[from] ?? times[i],
      right = times[i] ?? left
    if (left == null || right == null) throw new Error('Missing time anchors')
    const width = boundary(i) - boundary(from)
    for (let j = from + 1; j < i; j++) {
      times[j] = left + (right - left) * ((boundary(j) - boundary(from)) / width)
    }
  }
  return words.map((w, i) => {
    const start = times[2 * i]!,
      end = times[2 * i + 1]!
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start)
      throw new Error('Invalid word timing')
    return w.start == null || w.end == null ? { ...w, start, end, score: 0, interpolated: true } : { ...w, start, end }
  })
}

type Index = {
  first: number
  last: number
  furthest: Segment
  longest: Segment
  children?: [Index, Index]
}
const duration = (s: Span) => s.end - s.start
const midpoint = (s: Span) => s.start + duration(s) / 2

function index(sorted: Segment[], lo: number, hi: number): Index {
  if (hi - lo === 1) {
    const s = sorted[lo]!
    return { first: s.start, last: s.start, furthest: s, longest: s }
  }
  const mid = Math.floor((lo + hi) / 2)
  const a = index(sorted, lo, mid),
    b = index(sorted, mid, hi)
  return {
    first: a.first,
    last: b.last,
    furthest: a.furthest.end >= b.furthest.end ? a.furthest : b.furthest,
    longest: duration(a.longest) >= duration(b.longest) ? a.longest : b.longest,
    children: [a, b],
  }
}

function match(root: Index, w: Span) {
  let best = 0
  let speaker: string | undefined
  function visit(node: Index) {
    if (node.furthest.end <= w.start || w.end - Math.max(w.start, node.first) <= best) return
    // Before the word starts, maximize the end. Inside the word, maximize duration.
    // A segment crossing the right edge bounds all later overlaps.
    if (node.children && (node.furthest.end > w.end || (node.first < w.start && node.last > w.start))) {
      visit(node.children[0])
      visit(node.children[1])
      return
    }
    const s = node.last <= w.start ? node.furthest : node.longest
    const overlap = Math.min(w.end, s.end) - Math.max(w.start, s.start)
    if (overlap > best) {
      best = overlap
      speaker = s.speaker
    }
  }
  visit(root)
  return speaker
}

function nearest(sorted: Segment[], w: Span) {
  const t = midpoint(w)
  let lo = 0,
    hi = sorted.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (midpoint(sorted[mid]!) < t) lo = mid + 1
    else hi = mid
  }
  const before = sorted[lo - 1],
    after = sorted[lo]
  if (!before) return after?.speaker
  return !after || t - midpoint(before) <= midpoint(after) - t ? before.speaker : after.speaker
}

export function assignWordSpeakers(words: Word[], speakerSegments: Segment[], { fillNearest = false } = {}): Word[] {
  if (!words.length || !speakerSegments.length) return words.slice()
  const sorted = [...speakerSegments].sort((a, b) => a.start - b.start)
  const root = index(sorted, 0, sorted.length)
  const centers = fillNearest ? sorted.sort((a, b) => midpoint(a) - midpoint(b)) : []
  return words.map((w) => {
    const speaker = w.speaker ?? match(root, w) ?? (fillNearest ? nearest(centers, w) : undefined)
    return speaker ? { ...w, speaker } : w
  })
}

export function readAlignedWords(raw: unknown, speaker?: string) {
  const result = alignment.safeParse(raw)
  if (!result.success) return
  const { id, words, speakerSegments } = result.data
  try {
    const timed = interpolateWords(words)
    const assigned = speaker ? timed.map((w) => ({ ...w, speaker })) : assignWordSpeakers(timed, speakerSegments)
    return { id, words: assigned.map(({ word, ...rest }) => ({ ...rest, text: word })) }
  } catch {
    return undefined
  }
}
