import type { AgentItem } from '@pitter/protocol'
import type { Viewer } from '../src/terminals/terminal-relay.js'

function subscription(viewer: Viewer, hostId: string, sessionId: string) {
  const ref = { v: 1 as const, hostId, sessionId }
  let working = false
  let turnId: string | undefined
  return {
    sessionId,
    hostId,
    viewer,
    closed: false,
    state: () => ({ working, turnId }),
    snapshot(items: AgentItem[], turn?: string) {
      working = true
      turnId = turn
      viewer.send({ ...ref, type: 'agent.snapshot', items, working, turnId })
    },
    update(items: AgentItem[], busy = working, turn?: string) {
      working = busy
      turnId = turn
      viewer.send({ ...ref, type: 'agent.items', items, removed: [], working, turnId })
    },
    end() {
      this.closed = true
      viewer.send({ ...ref, type: 'agent.ended', reason: 'closed' })
    },
  }
}

export function agentViews() {
  const streams: ReturnType<typeof subscription>[] = []
  return {
    streams,
    async attach(viewer: Viewer, hostId: string, sessionId: string) {
      streams.push(subscription(viewer, hostId, sessionId))
    },
    detach(viewer: Viewer, hostId: string, sessionId: string) {
      for (const stream of streams)
        if (stream.viewer === viewer && stream.hostId === hostId && stream.sessionId === sessionId) stream.closed = true
    },
    detachAll(viewer: Viewer) {
      for (const stream of streams) if (stream.viewer === viewer) stream.closed = true
    },
    state(hostId: string, sessionId: string) {
      const stream = streams.findLast((s) => s.hostId === hostId && s.sessionId === sessionId)
      if (!stream) throw new Error('Missing subscription')
      return stream.state()
    },
  }
}
