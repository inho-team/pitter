import type { ChannelPage, ChannelSnapshot } from '@pitter/protocol'

const limit = 500
// Index append positions only. The authoritative history is still used for routing,
// duplicate suppression, storage and replication.
export class HistoryPages {
  private rooms = new Map<string, number[]>()
  private positions = new Map<string, number>()
  private indexed = 0
  private sync(data: ChannelSnapshot) {
    while (this.indexed < data.messages.length) {
      const index = this.indexed++
      const { id, roomId } = data.messages[index]!
      const indices = this.rooms.get(roomId) ?? []
      indices.push(index)
      this.rooms.set(roomId, indices)
      this.positions.set(id, index)
    }
  }
  private include(data: ChannelSnapshot, selected: Set<number>, index: number) {
    const row = data.messages[index]!
    selected.add(index)
    const root = this.positions.get(row.threadId)
    if (root !== undefined && data.messages[root]?.roomId === row.roomId) selected.add(root)
  }
  private collect(data: ChannelSnapshot, selected: Set<number>) {
    return Array.from(selected)
      .sort((a, b) => a - b)
      .map((i) => data.messages[i]!)
  }
  recent(data: ChannelSnapshot): ChannelSnapshot {
    this.sync(data)
    const selected = new Set<number>()
    const older = []
    for (const [roomId, indices] of this.rooms) {
      const tail = indices.slice(-limit)
      if (indices.length > limit) older.push({ roomId, before: data.messages[tail[0]!]!.id })
      for (const index of tail) this.include(data, selected, index)
    }
    for (const run of data.runs) {
      if (run.state === 'done' || run.state === 'failed') continue
      const index = this.positions.get(run.messageId)
      if (index !== undefined) this.include(data, selected, index)
    }
    return { ...data, messages: this.collect(data, selected), older }
  }
  page(data: ChannelSnapshot, roomId: string, before: string): ChannelPage | undefined {
    this.sync(data)
    const indices = this.rooms.get(roomId)
    const cursor = this.positions.get(before)
    if (!indices || cursor === undefined || data.messages[cursor]?.roomId !== roomId) return
    const end = indices.lastIndexOf(cursor)
    if (end < 0) return
    const selected = new Set<number>()
    const page = indices.slice(Math.max(0, end - limit), end)
    for (const index of page) this.include(data, selected, index)
    return {
      revision: data.revision,
      messages: this.collect(data, selected),
      before: end > limit ? data.messages[page[0]!]!.id : null,
    }
  }
}
