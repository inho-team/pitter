import type { AgentPart } from '@pitter/protocol'

type VisualSyntax = {
  parse(line: string): { file: string; title: string | null } | null
  pending(line: string): boolean
  limit: number
}

type Fence = { marker: '`' | '~'; width: number }

function nextFence(line: string, open: Fence | undefined): Fence | undefined {
  let start = 0
  while (start < 3 && line[start] === ' ') start++
  const marker = line[start]
  if (marker !== '`' && marker !== '~') return open

  let end = start
  while (line[end] === marker) end++
  const width = end - start
  if (open) {
    if (marker !== open.marker || width < open.width) return open
    return /[^ \t]/.test(line.slice(end)) ? open : undefined
  }
  if (width < 3 || (marker === '`' && line.includes('`', end))) return
  return { marker, width }
}

/** Leave ordinary answers intact. Slice raw text only where a visual or pending line interrupts it. */
export function splitAnswer(text: string, syntax: VisualSyntax): AgentPart[] | undefined {
  const parts: AgentPart[] = []
  let fence: Fence | undefined
  let visuals = 0
  let textStart = 0
  for (let start = 0, end = 0; start <= text.length; start = end + 1) {
    const newline = text.indexOf('\n', start)
    const last = newline === -1
    end = last ? text.length : newline
    const raw = text.slice(start, end)
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const inside = fence !== undefined
    fence = nextFence(line, fence)
    if (inside || fence) continue

    const visual = syntax.parse(line)
    if (!visual && !(last && syntax.pending(raw))) continue

    if (start > textStart) parts.push({ kind: 'text', text: text.slice(textStart, start) })
    if (visual) {
      visuals++
      parts.push({
        kind: 'visual',
        file: visual.file,
        ...(visual.title && { title: visual.title }),
        ...(visuals > syntax.limit && { over: true as const }),
      })
    } else {
      parts.push({ kind: 'text', text: raw, pending: true })
    }
    textStart = end + 1
  }
  if (!parts.length) return
  if (textStart < text.length) parts.push({ kind: 'text', text: text.slice(textStart) })
  return parts
}
