import { LocalSuggestions } from './local-suggestions.js'
import { randomUUID } from 'node:crypto'
import type { AgentServerMessage, ClientMessage } from '@pitter/protocol'
import type { LocalSessions } from './local-session.js'
import type { Viewer } from '../terminals/terminal-relay.js'
import { historyBudget } from './history-budget.js'

type ReadRequest = Extract<ClientMessage, { type: 'agent.older' | 'agent.toolOutput' }>
const key = (hostId: string, sessionId: string) => JSON.stringify([hostId, sessionId])

export class LocalViews {
  private readonly screens = new Map<string, Set<Viewer>>()
  private readonly sockets = new WeakMap<Viewer, string>()

  private readonly suggestions: LocalSuggestions
  setSuggestions(enabled: boolean) {
    if (!enabled) this.suggestions.clear()
  }
  constructor(
    readonly sessions: LocalSessions,
    source?: ConstructorParameters<typeof LocalSuggestions>[1],
  ) {
    this.suggestions = new LocalSuggestions(sessions, source)
    sessions.subscribe((event) => {
      const id = key(event.hostId, event.sessionId)
      const screens = this.screens.get(id)
      if (!screens) return
      this.suggestions.observe(id, event)
      if (event.type === 'agent.ended') this.screens.delete(id)
      for (const viewer of screens) viewer.send(event)
    })
  }

  // Older clients use a counter which starts over on each launch.
  requestId(viewer: Viewer, device: string | null, request: string) {
    if (!/^(?:req-|m)\d+$/.test(request)) return JSON.stringify([device, request])
    const socket = this.sockets.get(viewer) ?? randomUUID()
    this.sockets.set(viewer, socket)
    return JSON.stringify([device, socket, request])
  }

  attach(viewer: Viewer, hostId: string, sessionId: string, optIn = false) {
    const snapshot = this.sessions.snapshot(hostId, sessionId)
    const frame = historyBudget(snapshot, snapshot.historyEpoch)
    const id = key(hostId, sessionId)
    const screens = this.screens.get(id) ?? new Set<Viewer>()
    this.screens.set(id, screens)
    screens.add(viewer)
    const promptSuggestion = this.suggestions.attach(id, viewer, optIn)
    viewer.send(promptSuggestion ? { ...frame, promptSuggestion } : frame)
  }

  detach(viewer: Viewer, hostId: string, sessionId: string) {
    const id = key(hostId, sessionId)
    const screens = this.screens.get(id)
    this.suggestions.detach(id, viewer)
    if (screens?.delete(viewer) && !screens.size) this.screens.delete(id)
  }

  detachAll(viewer: Viewer) {
    for (const [id, screens] of this.screens) {
      this.suggestions.detach(id, viewer)
      if (screens.delete(viewer) && !screens.size) this.screens.delete(id)
    }
  }

  attached(hostId: string, sessionId: string, viewer?: Viewer) {
    const screens = this.screens.get(key(hostId, sessionId))
    return viewer ? screens?.has(viewer) : !!screens?.size
  }

  read(viewer: Viewer, a: ReadRequest): AgentServerMessage {
    const { hostId, sessionId, reqId } = a
    if (!this.attached(hostId, sessionId, viewer)) throw new Error('This is not a record of the open conversation.')
    const { items, historyEpoch } = this.sessions.snapshot(hostId, sessionId)
    if (a.type === 'agent.toolOutput') {
      const tool = items.find((i) => i.id === a.itemId && i.revision === a.revision)?.tool
      return {
        ...a,
        type: 'agent.toolResult',
        output: tool?.output
          ? { text: tool.output, ...(tool.outputBytes ? { totalBytes: tool.outputBytes } : {}) }
          : null,
      }
    }
    if (a.cursor.epoch !== historyEpoch) throw new Error('The conversation changed while the history was being read.')
    const before = items.filter(
      (i) => i.sequence && i.sequence >= (a.fromSequence ?? 1) && i.sequence < a.cursor.sequence,
    )
    const page = before.slice(-(a.limit ?? 100))
    const sequence = page[0]?.sequence
    return historyBudget(
      {
        v: 1 as const,
        type: 'agent.olderPage' as const,
        hostId,
        sessionId,
        reqId,
        items: page,
        ...(page.length < before.length && sequence ? { older: { epoch: historyEpoch, sequence } } : {}),
      },
      historyEpoch,
    )
  }
}
