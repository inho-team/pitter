import type { AgentImage, AgentItem, AgentSummary } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

export type Session = {
  summary: AgentSummary
  cwd: string
  providerId?: string
  phase: 'opening' | 'sending' | 'running' | 'idle' | 'uncertain' | 'closed'
  tempId?: string
  startedAt: number
  userId: string
  turnId?: string
  usage?: { input: number; output: number }
  lastEvent: number
  count: number
}
export type Receipt = { key: string; digest: string; sessionId: string }
const index = 'local-chat.sessions'
const key = (id: string) => 'local-chat.session.' + id

// Settings outside the channel key are local. Stream revisions update only the
// item and its checkpoint, never rewrite old history or attachment contents.
export class LocalHistory {
  readonly sessions = new Map<string, Session>()
  constructor(private readonly store: Store) {
    for (const id of store.getSetting<string[]>(index, [])) {
      const row = store.getSetting<Session | null>(key(id), null)
      if (row) this.sessions.set(id, row)
    }
  }

  receipt(id: string) {
    return this.store.getSetting<Receipt | null>(id, null)
  }

  items(s: Session) {
    const prefix = key(s.summary.sessionId)
    return Array.from({ length: s.count }, (_, i) => {
      const item = this.store.getSetting<AgentItem | null>(prefix + '.item.' + (i + 1), null)
      if (!item) throw new Error('This is not a record of the open conversation.')
      return item
    })
  }

  image(id: string, itemId: string, n: number) {
    return this.store.getSetting<AgentImage>(key(id) + '.image.' + itemId + '.' + n, { ok: false })
  }

  save(s: Session, items: AgentItem[], receipt?: Receipt, images?: AgentImage[]) {
    const id = s.summary.sessionId
    const prefix = key(id)
    const next = { ...s, lastEvent: s.lastEvent + 1, summary: { ...s.summary, updatedAt: Date.now() } }
    const updates = items.map((item) => ({ ...item, sequence: item.sequence ?? ++next.count }))
    this.store.transaction(() => {
      if (!this.sessions.has(id)) this.store.setSetting(index, [...this.sessions.keys(), id])
      this.store.setSetting(prefix, next)
      if (receipt) this.store.setSetting(receipt.key, receipt)
      if (s.usage && s.turnId && items.some((i) => i.kind === 'turn'))
        this.store.setSetting(prefix + '.usage.' + s.userId, { turnId: s.turnId, ...s.usage })
      for (const item of updates) this.store.setSetting(prefix + '.item.' + item.sequence, item)
      images?.forEach((image, n) => this.store.setSetting(prefix + '.image.' + s.userId + '.' + n, image))
    })
    this.sessions.set(id, next)
    return { next, updates }
  }
}
