import type { SlotRequest, SlotWait, SlotStatus } from '@pitter/protocol'

type Input = Omit<SlotRequest, 'since' | 'urgent' | 'reason'>
type Entry = {
  row: SlotRequest
  state: 'running' | 'queue' | 'waiting' | 'external'
  gate?: ReturnType<typeof Promise.withResolvers<void>>
  cancel: () => void
}
const stopped = () => new DOMException('Request canceled', 'AbortError')

// One synchronous owner per execution host. No await between choosing a turn and charging it.
export class AiSlots {
  private readonly entries = new Map<string, Entry>()
  private configured: SlotStatus['configured'] = 6
  private pressure: SlotStatus['pressure'] = 'normal'
  private next?: { level: SlotStatus['pressure']; since: number }
  constructor(private readonly now = Date.now) {}

  configure(limit: SlotStatus['configured']) {
    if (limit !== 'auto' && (!Number.isSafeInteger(limit) || limit < 0 || limit > 64))
      throw new RangeError('Invalid slot limit')
    this.configured = limit
    this.drain()
  }

  sample(level: SlotStatus['pressure']) {
    if (capacity[level] > capacity[this.pressure]) {
      if (this.next?.level !== level) this.next = { level, since: this.now() }
      if (this.now() - this.next.since < 30000) return
    }
    this.next = undefined
    this.pressure = level
    this.drain()
  }

  private get limit() {
    const safe = capacity[this.pressure]
    if (this.configured === 'auto') return safe
    return safe <= 3 ? Math.min(this.configured, safe) : this.configured
  }

  private rows(state: Entry['state']) {
    return [...this.entries.values()].filter((e) => e.state === state).map((e) => e.row)
  }

  private order() {
    const now = this.now()
    const running = this.rows('running')
    const rank = (r: SlotRequest) => (r.urgent ? 0 : r.direct || now - r.since >= 90000 ? 1 : 2)
    const queue = this.rows('queue').sort((a, b) => rank(a) - rank(b))
    // Simulate successive grants, including the last seat lent to a verified coordinator.
    let lead = running.some((r) => r.coordinator)
    for (let i = 0; i < queue.length && !lead; i++) {
      const head = queue[i]!
      if (!head.urgent && this.limit - running.length - i <= 1 && now - head.since < 90000) {
        const j = queue.findIndex((r, index) => index >= i && r.coordinator)
        if (j > i) queue.splice(i, 0, ...queue.splice(j, 1))
      }
      lead = queue[i]!.coordinator
    }
    return queue
  }

  snapshot() {
    return {
      configured: this.configured,
      pressure: this.pressure,
      limit: this.limit,
      running: this.rows('running'),
      waiting: this.rows('waiting'),
      queue: this.order(),
      external: this.rows('external'),
    }
  }

  urgent(id: string) {
    const entry = this.entries.get(id)
    if (entry?.state !== 'queue' || !entry.row.direct) return false
    entry.row.urgent = true
    return true
  }

  cancel(id: string) {
    const entry = this.entries.get(id)
    if (entry?.state !== 'queue') return false
    entry.cancel()
    return true
  }

  private drain() {
    const free = this.limit - this.rows('running').length
    if (free <= 0) return
    for (const row of this.order().slice(0, free)) {
      const entry = this.entries.get(row.id)!
      entry.state = 'running'
      row.since = this.now()
      delete row.reason
      entry.gate?.resolve()
      delete entry.gate
    }
  }

  private acquire(entry: Entry) {
    if (entry.state === 'running' || entry.state === 'external') return
    if (!entry.gate) {
      entry.gate = Promise.withResolvers<void>()
      entry.state = 'queue'
      entry.row.since = this.now()
      this.entries.delete(entry.row.id)
      this.entries.set(entry.row.id, entry)
      this.drain()
    }
    return entry.gate?.promise
  }

  enter(input: Input, signal: AbortSignal, cancel: () => void, external = false) {
    const { id } = input
    if (signal.aborted || this.entries.has(id)) throw stopped()
    const entry: Entry = {
      row: { ...input, urgent: false, since: this.now() },
      state: external ? 'external' : 'queue',
      cancel,
    }
    this.entries.set(id, entry)
    const finish = () => {
      if (this.entries.get(id) !== entry) return
      signal.removeEventListener('abort', abort)
      this.entries.delete(id)
      entry.gate?.reject(stopped())
      this.drain()
    }
    const abort = () => {
      if (entry.state !== 'running' && entry.state !== 'external') finish()
    }
    signal.addEventListener('abort', abort, { once: true })
    const resume = async () => {
      if (signal.aborted || this.entries.get(id) !== entry) throw stopped()
      const ready = this.acquire(entry)
      if (ready) await ready
      if (signal.aborted || this.entries.get(id) !== entry) throw stopped()
    }
    const wait = async <T>(reason: SlotWait, result: Promise<T>, busy = () => false): Promise<T> => {
      if (entry.state === 'running' && !busy()) {
        entry.state = 'waiting'
        entry.row.reason = reason
        entry.row.since = this.now()
        this.drain()
      }
      try {
        return await result
      } finally {
        await resume()
      }
    }
    return { ready: this.acquire(entry), wait, finish }
  }
}
const capacity = { critical: 0, busy: 3, unknown: 3, normal: 6, idle: 8 }
