/** Integer microseconds at the Studio boundary. Engine offsets arrive in seconds. */
export type TimeUs = number
type Span = { start: number; end: number }
type Layer = {
  track: 'scene' | 'audio'
  id: string
  startUs: TimeUs
  endUs: TimeUs
  refs: string[]
}

function rate(fps: number) {
  if (!Number.isFinite(fps) || fps < 1 || fps > 1_000_000) throw new RangeError('Invalid frame rate.')
  for (const num of [24000, 30000, 60000]) {
    if (fps === num / 1001 || fps === Math.round(num / 1.001) / 1000) return [num, 1001] as const
  }
  return [Math.round(fps * 1_000_000), 1_000_000] as const
}

/** Round the absolute frame index, never accumulate rounded frame durations. */
export function snapUs(us: TimeUs, fps: number): TimeUs {
  const [num, den] = rate(fps)
  const frame = Math.round((us * num) / (1_000_000 * den))
  return Math.round((frame * 1_000_000 * den) / num)
}

export function timelineLayers(
  t: { fps: number; lines: (Span & { id: string })[]; scenes: Span[] },
  refs: string[][],
): Layer[] {
  const span = (s: Span, rate: number) => ({
    startUs: s.start < 0 ? Math.min(-1, snapUs(s.start * 1_000_000, rate)) : snapUs(s.start * 1_000_000, rate),
    endUs: snapUs(s.end * 1_000_000, rate),
  })
  return [
    ...t.lines.map((line) => ({ track: 'audio' as const, id: line.id, refs: [], ...span(line, 48000) })),
    ...t.scenes.map((scene, i) => ({
      track: 'scene' as const,
      id: String(i),
      refs: refs[i] ?? [],
      ...span(scene, t.fps),
    })),
  ]
}

export function normalizeLayers(layers: Layer[], fps: number) {
  const end = { scene: 0, audio: 0 }
  return layers.map((layer) => {
    const grid = layer.track === 'audio' ? 48000 : fps
    const startUs = Math.max(end[layer.track], snapUs(layer.startUs, grid))
    const endUs = Math.max(snapUs(startUs + 1_000_000 / grid, grid), snapUs(layer.endUs, grid))
    end[layer.track] = endUs
    return { ...layer, startUs, endUs }
  })
}

type Problem = {
  code:
    | 'NegativeLayerStart'
    | 'InvalidRange'
    | 'LayerOverlap'
    | 'MissingReference'
    | 'OffGridLayerBoundary'
    | 'DuplicateLine'
    | 'FpsLockedByContent'
  track: Layer['track']
  id: string
  snapTo?: TimeUs
}

export function validateTimeline(layers: Layer[], fps: number, previousFps = fps): Problem[] {
  const issues: Problem[] = []
  const ids = new Set<string>()
  const end = { scene: 0, audio: 0 }
  if (layers.length && fps !== previousFps) issues.push({ code: 'FpsLockedByContent', track: 'scene', id: '0' })
  for (const { id, track } of layers) {
    if (track !== 'audio') continue
    if (ids.has(id)) issues.push({ code: 'DuplicateLine', track, id })
    ids.add(id)
  }
  for (const { id, track, startUs, endUs, refs } of layers) {
    if (startUs < 0) issues.push({ code: 'NegativeLayerStart', id, track })
    else if (startUs < end[track]) issues.push({ code: 'LayerOverlap', id, track })
    if (!Number.isSafeInteger(startUs) || !Number.isSafeInteger(endUs) || endUs <= startUs)
      issues.push({ code: 'InvalidRange', id, track })
    for (const us of [startUs, endUs]) {
      const snapTo = snapUs(us, track === 'audio' ? 48000 : fps)
      if (us !== snapTo) issues.push({ code: 'OffGridLayerBoundary', track, id, snapTo })
    }
    for (const ref of refs) if (!ids.has(ref)) issues.push({ code: 'MissingReference', id: ref, track })
    end[track] = Math.max(end[track], endUs)
  }
  return issues
}
