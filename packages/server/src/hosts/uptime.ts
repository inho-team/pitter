import type { Store } from '../storage/store.js'

const SLOT = 120_000
const PER_DAY = 720
type Day = { day: number; total: number; up: number }
type History = { days: Day[]; slot?: number; lastConnectedAt?: number }

/** Count one check per observed two-minute slot, so rapid retries do not bias availability. */
export class HostUptime {
  private readonly history: History
  private readonly key: string

  constructor(
    private store: Store,
    id: string,
  ) {
    this.key = 'hostUptime.' + id
    this.history = store.getSetting<History | null>(this.key, null) ?? { days: [] }
    this.trim(Math.floor(Date.now() / SLOT))
  }

  private trim(slot: number) {
    const day = Math.floor(slot / PER_DAY)
    this.history.days = this.history.days.filter((d) => d.day > day - 14 && d.day <= day)
    return day
  }

  observe(up: boolean) {
    const now = Date.now()
    const slot = Math.floor(now / SLOT)
    const h = this.history
    if (up) h.lastConnectedAt = now
    if (h.slot === slot) return
    const day = this.trim(slot)
    let row = h.days.at(-1)
    if (!row || row.day !== day) {
      row = { day, total: 0, up: 0 }
      h.days.push(row)
    }
    row.total++
    if (up) row.up++
    h.slot = slot
    this.store.setSetting(this.key, h)
  }

  get alwaysOn() {
    let total = 0
    let up = 0
    for (const d of this.history.days) {
      total += d.total
      up += d.up
    }
    return total < PER_DAY ? undefined : up * 5 >= total * 4
  }

  summary(connected: boolean) {
    const { lastConnectedAt } = this.history
    const alwaysOn = this.alwaysOn
    return {
      ...(alwaysOn === undefined ? {} : { alwaysOn }),
      ...(!connected && lastConnectedAt !== undefined ? { lastConnectedAt } : {}),
    }
  }

  clear() {
    this.store.setSetting(this.key, null)
  }
}
