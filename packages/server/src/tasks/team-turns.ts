import type { AgentRelay } from '../agents/agent-relay.js'

type Relay = Pick<AgentRelay, 'attach' | 'detachAll' | 'state'>

// Observe the existing chat streams without storing message text. A claim
// and a provider turn have independent budgets with the same upper bound.
export class TeamTurns {
  private readonly cleanup = new Map<string, () => void>()
  constructor(private readonly relay: Relay) {}

  watch(id: string, host: string, sessions: string[], limit: number, stop: () => void) {
    const counts = new Map<string, { working: boolean; turn: string | undefined; count: number }>()
    const lost = () => {
      if (this.cleanup.has(id)) stop()
    }
    // A stalled subscription must not leave an unmetered team running.
    const initial = setTimeout(lost, 15000)
    initial.unref()
    const viewer: Parameters<Relay['attach']>[0] = {
      bufferedAmount: () => 0,
      send: (message) => {
        if (!this.cleanup.has(id)) return
        if (message.type === 'agent.ended') return lost()
        if (message.type !== 'agent.items' && message.type !== 'agent.snapshot') return
        const session = message.sessionId
        const { working, turnId } = this.relay.state(host, session)
        const previous = counts.get(session)
        const started = working && (!previous?.working || (turnId && previous.turn && turnId !== previous.turn))
        const count = (previous?.count ?? 0) + (started ? 1 : 0)
        if (count > limit) return lost()
        counts.set(session, { working, turn: turnId, count })
        if (counts.size === sessions.length) clearTimeout(initial)
      },
    }
    this.cleanup.set(id, () => {
      clearTimeout(initial)
      this.relay.detachAll(viewer)
    })
    for (const session of sessions) {
      if (!this.cleanup.has(id)) break
      void this.relay.attach(viewer, host, session).catch(lost)
    }
  }

  detach(id: string) {
    const close = this.cleanup.get(id)
    this.cleanup.delete(id)
    close?.()
  }
}
