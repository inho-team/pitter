import type { AgentItem, AgentSummary, HandoffRequest, HandoffRecord } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

export class HandoffSourceReadOnly extends Error {}

const key = (host: string, session: string) => 'handoff.' + JSON.stringify([host, session])
const endpoint = ({ sessionId, agent, model }: AgentSummary) => ({ sessionId, agent, model })

/** Store the two links in the same transaction as the new chat's first message. */
export class HandoffHistory {
  constructor(private readonly store: Pick<Store, 'getSetting' | 'setSetting'>) {}

  private history(host: string, session: string) {
    return this.store.getSetting<HandoffRecord[]>(key(host, session), [])
  }

  markers(host: string, session: string): AgentItem[] {
    return this.history(host, session).map((handoff) => ({
      id: 'handoff:' + handoff.to.sessionId,
      revision: 1,
      kind: 'handoff',
      handoff,
    }))
  }

  record(from: AgentSummary, to: AgentSummary, request: HandoffRequest) {
    const { sessionId, ...counts } = request
    const link = { ...counts, at: Date.now(), from: endpoint(from), to: endpoint(to) }
    for (const id of [sessionId, to.sessionId])
      this.store.setSetting(key(to.hostId, id), [...this.history(to.hostId, id), link])
  }

  writable(host: string, session: string) {
    if (this.history(host, session).some((h) => h.from.sessionId === session))
      throw new HandoffSourceReadOnly('The original conversation is read-only.')
  }
}
