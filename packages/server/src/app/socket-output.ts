import type { RowPatch, ServerMessage, SnapshotDelta } from '@pitter/protocol'
import type { WebSocket } from 'ws'
import { SLOW_VIEWER_BYTES, type Viewer } from '../terminals/terminal-relay.js'

// Store serialized values because workflow runs can be mutated between emissions.
function changes() {
  let previous = new Map<string, { index: number; json: string }>()
  return <T extends { id: string }>(rows: T[]) => {
    const next = new Map<string, { index: number; json: string }>()
    const patch: RowPatch<T> = []
    for (const [index, row] of rows.entries()) {
      const json = JSON.stringify(row)
      next.set(row.id, { index, json })
      const old = previous.get(row.id)
      if (old?.json !== json) {
        patch.push(row)
        continue
      }
      const last = patch.at(-1)
      if (Array.isArray(last) && last[0] + last[1] === old.index) last[1]++
      else patch.push([old.index, 1])
    }
    previous = next
    return patch
  }
}
export function snapshotEncoder() {
  const tickets = changes(),
    notes = changes(),
    workflows = changes(),
    runs = changes()
  const versions = { 'tickets.changed': 0, 'notes.changed': 0, 'workflows.changed': 0 }
  return (m: ServerMessage): ServerMessage | SnapshotDelta => {
    const stream = m.type
    if (stream !== 'tickets.changed' && stream !== 'notes.changed' && stream !== 'workflows.changed') return m
    const version = versions[stream]++
    const base = { v: 1, type: 'snapshot.delta', version } as const
    switch (m.type) {
      case 'tickets.changed': {
        const patch = tickets(m.tickets)
        return version ? { ...base, stream: m.type, tickets: patch } : m
      }
      case 'notes.changed': {
        const patch = notes(m.notes)
        return version ? { ...base, stream: m.type, notes: patch } : m
      }
      case 'workflows.changed': {
        const definitions = workflows(m.workflows),
          history = runs(m.runs)
        return version ? { ...base, stream: m.type, workflows: definitions, runs: history } : m
      }
    }
  }
}
export function socketViewer(
  ws: Pick<WebSocket, 'bufferedAmount' | 'terminate' | 'send'>,
  connected: () => boolean,
  delta: boolean,
): Viewer {
  const encode = delta ? snapshotEncoder() : undefined
  let stopped = false
  return {
    send(message) {
      if (stopped || !connected()) return
      // Terminal data and slow-client recovery already have a dedicated relay limit.
      if (!message.type.startsWith('terminal.') && ws.bufferedAmount > SLOW_VIEWER_BYTES) {
        stopped = true
        ws.terminate()
        return
      }
      ws.send(JSON.stringify(encode ? encode(message) : message))
    },
    bufferedAmount: () => ws.bufferedAmount,
  }
}
