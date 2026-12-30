import type { AgentHistoryCursor, AgentItem } from '@pitter/protocol'

const MAX_BYTES = 1024 * 1024
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

function deferOutput(item: AgentItem): AgentItem {
  if (!item.tool?.output) return item
  const { output, ...tool } = item.tool
  return { ...item, tool: { ...tool, outputBytes: tool.outputBytes ?? Buffer.byteLength(output) } }
}

// Avoid constructing a potentially huge JSON string just to decide whether to defer output.
function fits(frame: Frame) {
  let total = bytes({ ...frame, items: [] })
  for (const item of frame.items) {
    if ((item.tool?.output?.length ?? 0) > MAX_BYTES) return false
    total += bytes(item) + 1
    if (total > MAX_BYTES + 1) return false
  }
  return total <= MAX_BYTES + (frame.items.length ? 1 : 0)
}

type Frame = { items: AgentItem[]; older?: AgentHistoryCursor }

/** Keep a contiguous suffix so the next before-cursor retrieves every excluded sequence. */
export function historyBudget<T extends Frame>(frame: T, epoch?: string): T {
  if (fits(frame)) return frame
  const compact = { ...frame, items: frame.items.map(deferOutput) }
  if (fits(compact)) return compact

  // Handoff links determine whether a conversation is read-only and have no message sequence.
  const links = compact.items.filter((i) => i.kind === 'handoff')
  const items = compact.items.filter((i) => i.kind !== 'handoff')
  // Reserve space for the cursor, including JSON escaping of an opaque epoch.
  let available = MAX_BYTES - bytes({ ...frame, items: links, older: { epoch, sequence: Number.MAX_SAFE_INTEGER } })
  let start = items.length
  while (start > 0) {
    let i = start - 1
    const sequence = items[i]!.sequence
    do {
      available -= bytes(items[i]!) + 1
      i--
    } while (i >= 0 && sequence !== undefined && items[i]!.sequence === sequence)
    if (available < 0) break
    start = i + 1
  }
  // An individual row can exceed the whole frame. Keep its identity and a marked preview.
  if (start === items.length && start) {
    const last = items[--start]!
    items[start] = {
      id: last.id,
      revision: last.revision,
      kind: last.kind,
      text: (last.text ?? last.tool?.input ?? '').slice(0, 8000) + '…',
      excludeFromRecall: true,
      ...(last.historical ? { historical: true } : {}),
      ...(last.sequence !== undefined ? { sequence: last.sequence } : {}),
    }
  }
  const sequence = items[start]?.sequence
  const result = {
    ...frame,
    items: [...links, ...items.slice(start)],
    ...(start && epoch && sequence ? { older: { epoch, sequence } } : {}),
  }
  if (bytes(result) > MAX_BYTES) throw new Error('History metadata exceeds the frame limit.')
  return result
}
