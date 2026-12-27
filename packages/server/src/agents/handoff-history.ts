import type { AgentItem, HandoffRecord } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

export class HandoffSourceReadOnly extends Error {}

const key = (host: string, session: string) => 'handoff.' + JSON.stringify([host, session])

/** Metadata only. Neither the preview nor any transcript is stored here. */
export class HandoffHistory {
  private readonly links = new Map<string, HandoffRecord[]>()
  private readonly transfers = new Set<string>()
  constructor(
    private readonly store: Pick<Store, 'getSetting' | 'setSetting' | 'transaction'> | undefined,
    private readonly publish: (host: string, session: string, items: AgentItem[]) => void,
    private readonly log: (line: string) => void,
  ) {}
  private history(k: string) {
    return this.links.get(k) ?? this.store?.getSetting<HandoffRecord[]>(k, []) ?? []
  }
  markers(host: string, session: string): AgentItem[] {
    return this.history(key(host, session)).map((handoff) => ({
      id: 'handoff:' + handoff.to.sessionId,
      revision: 1,
      kind: 'handoff',
      handoff,
    }))
  }
  record(host: string, link: HandoffRecord) {
    const sessions = [link.from.sessionId, link.to.sessionId]
    const entries = sessions.map((session) => {
      const k = key(host, session)
      return { k, links: [...this.history(k), link] }
    })
    try {
      this.store?.transaction(() => {
        for (const { k, links } of entries) this.store?.setSetting(k, links)
      })
    } catch {
      // Creation has already succeeded. Returning an error could prompt a duplicate launch.
      this.log('Could not persist handoff links.')
    }
    for (const { k, links } of entries) this.links.set(k, links)
    for (const session of sessions) this.publish(host, session, this.markers(host, session))
  }
  reserve(host: string, session?: string) {
    if (!session) return
    this.writable(host, session)
    const k = key(host, session)
    this.transfers.add(k)
    return () => {
      this.transfers.delete(k)
    }
  }
  writable(host: string, session: string) {
    const k = key(host, session)
    if (this.transfers.has(k)) throw new Error('Handoff in progress.')
    if (this.history(k).some((h) => h.from.sessionId === session))
      throw new HandoffSourceReadOnly('The original conversation is read-only.')
  }
}
