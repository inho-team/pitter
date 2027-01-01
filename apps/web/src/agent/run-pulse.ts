import { workToolKind, type AgentItem } from '@pitter/protocol'

export const pulseKinds = ['tool', 'write', 'search', 'think'] as const
export type PulseEventKind = (typeof pulseKinds)[number]
export type PulseEvent = { id: string; at: number; kind: PulseEventKind; label: string }
export type RunPulseStatus = 'working' | 'quiet' | 'waiting' | 'rate-limited' | 'retrying' | 'stopped' | 'done'

export type RunPulseProps = {
  events: readonly PulseEvent[]
  now: number
  expectedGapMs?: number
  status?: RunPulseStatus
  activity?: string
  waiting?: { question: string; since?: number }
  limit?: { resumesAt: number; label: string }
  retry?: { attempt: number; of: number; cause?: string }
  stop?: {
    by: 'you' | 'error' | 'limit' | 'policy'
    cause: string
    lastAction?: string
    kept?: string
    canResume?: boolean
  }
  selectedId?: string | null
  defaultSelectedId?: string | null
  onSelect?: (event: PulseEvent | null) => void
  windowMs?: number
  clockStepMs?: number
  title?: string
  source?: string
  onNudge?: () => void
  onStop?: () => void
  onResume?: () => void
  onOpen?: () => void
}

function expected(events: readonly PulseEvent[]) {
  const recent = events.slice(-11)
  const gaps = recent
    .slice(1)
    .map((e, i) => e.at - recent[i]!.at)
    .sort((a, b) => a - b)
  if (!gaps.length) return 30000
  const mid = Math.floor(gaps.length / 2)
  const median = (gaps[mid]! + gaps[Math.floor((gaps.length - 1) / 2)]!) / 2
  return Math.min(120000, Math.max(10000, 3 * median))
}

export function deriveRunPulse(
  events: readonly PulseEvent[],
  now: number,
  expectedGapMs?: number,
  status: RunPulseStatus = 'working',
) {
  const ordered = events.filter((e) => e.at >= 0 && e.at <= now).sort((a, b) => a.at - b.at)
  const counts = { tool: 0, write: 0, search: 0, think: 0 }
  for (const e of ordered) counts[e.kind]++
  const lastEvent = ordered.at(-1)
  const gapMs = now - (lastEvent?.at ?? 0)
  const gap = expectedGapMs ?? expected(ordered)
  return {
    ordered,
    counts,
    lastEvent,
    gapMs,
    expectedGapMs: gap,
    bandStart: Math.max(0, now - gap),
    stalled: status === 'working' && !!lastEvent && gapMs > gap,
    ratePerMin: now > 0 ? Math.round((ordered.length * 60000) / now) : 0,
  }
}

export function pulseKind(item: AgentItem): PulseEventKind | undefined {
  if (item.kind === 'reasoning') return 'think'
  if (item.kind === 'diff') return 'write'
  if (item.kind !== 'tool' || !item.tool) return
  const name = item.tool.name
  if (/search|grep|glob|find/i.test(name)) return 'search'
  const kind = workToolKind(name)
  if (kind === 'ask') return 'think'
  if (kind === 'edit' || item.activity?.edits?.length) return 'write'
  return 'tool'
}

export function turnEvents(items: readonly AgentItem[], start: number): PulseEvent[] {
  return items
    .flatMap((item) => {
      const kind = pulseKind(item)
      if (!kind || item.observedAt === undefined || item.observedAt < start) return []
      return [{ kind, at: item.observedAt - start, id: item.id, label: item.tool?.name ?? '' }]
    })
    .sort((a, b) => a.at - b.at)
}

export function pulseTime(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
