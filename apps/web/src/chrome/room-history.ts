import type { ChannelSnapshot, ChannelPage, ChannelMessage } from '@pitter/protocol'

function join(first: ChannelMessage[], second: ChannelMessage[]) {
  const rows = new Map(first.map((row) => [row.id, row]))
  for (const row of second) rows.set(row.id, row)
  return [...rows.values()].sort((a, b) => a.at - b.at)
}
export function prependPage(data: ChannelSnapshot, roomId: string, before: string, page: ChannelPage) {
  if (
    !data.older?.some((x) => x.roomId === roomId && x.before === before) ||
    page.messages.some((m) => m.roomId !== roomId)
  )
    return data
  const older = data.older.filter((x) => x.roomId !== roomId)
  if (page.before) older.push({ roomId, before: page.before })
  return { ...data, older, messages: join(page.messages, data.messages) }
}
export function keepPages(data: ChannelSnapshot, next: ChannelSnapshot, expanded: Set<string>) {
  if (!expanded.size || !next.older?.length) return next
  const ids = new Set(data.messages.map((m) => m.id))
  const keep = new Set(next.older.filter((x) => expanded.has(x.roomId) && ids.has(x.before)).map((x) => x.roomId))
  const older = next.older.filter((x) => !keep.has(x.roomId))
  for (const cursor of data.older ?? []) if (keep.has(cursor.roomId)) older.push(cursor)
  return {
    ...next,
    older,
    messages: join(
      data.messages.filter((m) => keep.has(m.roomId)),
      next.messages,
    ),
  }
}
