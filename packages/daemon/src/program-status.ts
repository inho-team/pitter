import { AgentState, type ProgramStatusReport as StatusReport } from '@pitter/protocol'
import * as z from 'zod'

// The code that reads the signal is in the shared module. Only the part that remembers the last state per terminal lives here.
export {
  parseProgramStatus as parseStatus,
  PROGRAM_STATUS_REPLY as STATUS_REPLY,
  type ProgramStatusReport as StatusReport,
} from '@pitter/protocol'

/** The shape stored in session.json. asks are active child reports, including requests from older daemons. */
const SavedStatus = z.object({ root: AgentState.optional(), asks: z.record(z.string(), AgentState).optional() })
export type SavedStatus = z.infer<typeof SavedStatus>

const MAX_ASKS = 256

/** The last state of the programs running in one terminal. */
export class AgentStatus {
  private root: AgentState | undefined
  private readonly asks: Map<string, AgentState>

  /** Read from a file, so the shape may differ. If it does, discard it. */
  constructor(saved?: unknown) {
    const { root, asks } = SavedStatus.safeParse(saved).data ?? {}
    this.root = root
    this.asks = new Map(Object.entries(asks ?? {}))
  }

  apply({ id, state, ...text }: StatusReport, now: number): void {
    if (id === undefined) {
      if (state === 'clear') this.reset()
      else this.root = { state, ...text, at: this.root?.state === state ? this.root.at : now }
      return
    }
    if (state === 'blocked' || state === 'error' || state === 'working') {
      const previous = this.asks.get(id)
      const at = previous?.state === state ? previous.at : now
      if (!this.asks.has(id) && this.asks.size >= MAX_ASKS) this.asks.delete(this.asks.keys().next().value!)
      this.asks.set(id, { state, ...text, at })
      return
    }
    this.asks.delete(id)
    if (state !== 'clear') return
    for (const key of this.asks.keys()) if (key.startsWith(`${id}/`)) this.asks.delete(key)
  }

  /** The program ended. */
  reset(): void {
    this.root = undefined
    this.asks.clear()
  }

  /** The state to show. The program's own request or error comes first, then the oldest request. */
  get current(): AgentState | undefined {
    if (this.root?.state === 'blocked' || this.root?.state === 'error') return this.root
    const children = [...this.asks.values()]
    if (!children.length) return this.root
    const attention = children
      .filter((c) => c.state === 'blocked' || c.state === 'error')
      .sort((a, b) => a.at - b.at)[0]
    const parent = this.root
    const display = attention ?? (parent?.state === 'working' ? parent : children[0]!)
    const scores = children.flatMap((c) => (c.progress === undefined ? [] : [c.progress]))
    const progress =
      (parent?.state === 'working' ? parent.progress : undefined) ??
      (scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : undefined)
    return { ...(parent?.app ? { app: parent.app } : {}), ...display, ...(progress === undefined ? {} : { progress }) }
  }

  /** The program itself is working, not only something under it. */
  get working(): boolean {
    return this.root?.state === 'working'
  }

  get saved(): SavedStatus | undefined {
    if (!this.root && this.asks.size === 0) return undefined
    return {
      ...(this.root ? { root: this.root } : {}),
      ...(this.asks.size ? { asks: Object.fromEntries(this.asks) } : {}),
    }
  }
}
