import type { ServerMessage, SnapshotDelta, RowPatch } from '@pitter/protocol'

function apply<T extends { id: string }>(rows: T[], patch: RowPatch<T>) {
  if (!Array.isArray(patch)) throw Error()
  const next: T[] = []
  const used = new Set<string>()
  const put = (row: T) => {
    if (typeof row?.id !== 'string' || used.has(row.id)) throw Error()
    used.add(row.id)
    next.push(row)
  }
  for (const item of patch) {
    if (!Array.isArray(item)) {
      put(item)
      continue
    }
    const [offset, n] = item
    if (
      item.length !== 2 ||
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(n) ||
      offset < 0 ||
      n < 1 ||
      offset + n > rows.length
    )
      throw Error()
    for (let i = offset; i < offset + n; i++) put(rows[i]!)
  }
  return next
}

export function snapshotStream() {
  const previous = new Map<string, { version: number; message: ServerMessage }>()
  function restore(d: SnapshotDelta): ServerMessage {
    const last = previous.get(d.stream)
    if (d.v !== 1 || !last || d.version !== last.version + 1) throw Error()
    const m = last.message
    if (m.type === 'tickets.changed' && d.stream === m.type) return { ...m, tickets: apply(m.tickets, d.tickets) }
    if (m.type === 'notes.changed' && d.stream === m.type) return { ...m, notes: apply(m.notes, d.notes) }
    if (m.type === 'workflows.changed' && d.stream === m.type)
      return { ...m, workflows: apply(m.workflows, d.workflows), runs: apply(m.runs, d.runs) }
    throw Error()
  }
  return (wire: ServerMessage | SnapshotDelta) => {
    let message: ServerMessage
    try {
      message = wire.type === 'snapshot.delta' ? restore(wire) : wire
    } catch {
      return undefined
    }
    if (
      message.type === 'tickets.changed' ||
      message.type === 'notes.changed' ||
      message.type === 'workflows.changed'
    ) {
      previous.set(message.type, { version: wire.type === 'snapshot.delta' ? wire.version : 0, message })
    }
    return message
  }
}
