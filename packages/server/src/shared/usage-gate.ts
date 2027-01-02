import { isRetiredAgent, type EngineUsage, type PitterSettings, type UsageWindow } from '@pitter/protocol'
type Allowance = 'ok' | 'paused' | 'full'

const minute = 60_000
type Point = { at: number; used: number; reset: number | undefined }
/** unreadable: the user saved a limit that cannot be read. */
export type Limits = PitterSettings['usage'] & { unreadable?: boolean }
type Engine = EngineUsage['engine']
export type Switch = { agent: Engine; model?: string; notice: string }

export class UsageGate {
  private readonly seen = new Map<string, { at: number; engines: EngineUsage[] }>()
  private sequence = 0
  private readonly completed = new Map<string, number>()
  private readonly failed = new Set<string>()
  private readonly claimed = new Set<string>()
  private readonly samples = new Map<string, Point[]>()

  constructor(
    private readonly settings: () => Limits,
    private readonly now: () => number = Date.now,
    private readonly log: (line: string) => void = () => {},
    private readonly notify: (line: string, notify: boolean) => void = () => {},
  ) {}

  wanted(): boolean {
    const s = this.settings()
    return s.handoff || s.stopAt50
  }
  proactive() {
    const s = this.settings()
    return s.autoResume === true || s.stopAt50 || (!!s.routing && s.handoff)
  }
  claim(hostId: string): boolean {
    if (this.claimed.has(hostId)) return false
    this.claimed.add(hostId)
    return true
  }
  // Polls and manual refreshes share the same per-device ordering. A cache read
  // can finish before an earlier provider refresh with a newer sample.
  async read(host: string, pending: Promise<EngineUsage[]>) {
    const id = ++this.sequence
    let rows: EngineUsage[]
    try {
      rows = await pending
    } catch (error) {
      if (id > (this.completed.get(host) ?? 0)) {
        this.completed.set(host, id)
        this.failed.add(host)
      }
      throw error
    }
    const last = this.completed.get(host) ?? 0
    const previous = this.seen.get(host)?.engines ?? []
    if (id < last && this.failed.has(host)) throw new Error('Could not read usage from the device.')
    const base = id < last ? previous : rows
    const other = id < last ? rows : previous
    const engines = base.map((row) => {
      const alt = other.find((e) => e.engine === row.engine)
      if (row.status !== 'ok' || alt?.status !== 'ok' || !row.updatedAt || !alt.updatedAt) return row
      return alt.updatedAt > row.updatedAt && alt.updatedAt <= this.now() ? alt : row
    })
    if (id < last && engines.every((row, i) => row === previous[i])) return this.readings(host, previous, this.now())
    this.completed.set(host, Math.max(id, last))
    this.failed.delete(host)
    return this.set(host, engines)
  }

  set(hostId: string, engines: EngineUsage[]) {
    this.claimed.add(hostId)
    const at = this.now()
    this.seen.set(hostId, { at, engines })
    return this.readings(hostId, engines, at)
  }
  private readings(hostId: string, engines: EngineUsage[], at: number) {
    return engines.map((e) => ({ ...e, windows: e.windows.map((w) => this.predict(hostId, e, w, at)) }))
  }

  private predict(
    host: string,
    e: EngineUsage,
    { forecastAt: _forecast, ...w }: UsageWindow,
    now: number,
  ): UsageWindow {
    const at = e.updatedAt
    const key = JSON.stringify([host, e.engine, w.kind])
    if (
      !at ||
      at > now ||
      now - at > 15 * minute ||
      e.status !== 'ok' ||
      (w.resetsAt !== undefined && w.resetsAt <= now)
    )
      return w
    let series = (this.samples.get(key) ?? []).filter((p) => at - p.at <= 120 * minute)
    const last = series.at(-1)
    if (last && (last.reset !== w.resetsAt || last.used > w.usedPercent || last.at > at)) series = []
    if (series.at(-1)?.at !== at) series.push({ at, used: w.usedPercent, reset: w.resetsAt })
    this.samples.set(key, series.slice(-121))
    const first = series[0]!
    if (series.length < 3 || at - first.at < 30 * minute || first.used >= w.usedPercent) return w
    const forecastAt = Math.round(at + ((100 - w.usedPercent) * (at - first.at)) / (w.usedPercent - first.used))
    return forecastAt > now && forecastAt < (w.resetsAt ?? Infinity) ? { ...w, forecastAt } : w
  }

  private fresh(host: string, agent: string) {
    const row = this.seen.get(host)
    const e = row?.engines.find((x) => x.engine === agent)
    if (!row || !e || e.status !== 'ok') return
    const now = this.now(),
      at = e.updatedAt ?? row.at
    if (at > now || now - at > 15 * minute || now - row.at > 15 * minute) return
    return e.windows.filter((w) => w.resetsAt === undefined || w.resetsAt > now)
  }

  exhausted(host: string, agent: string) {
    return this.fresh(host, agent)?.filter((w) => w.usedPercent >= 100) ?? []
  }

  allowance(host: string, agent: string): Allowance {
    const windows = this.fresh(host, agent) ?? []
    const s = this.settings()
    if (s.unreadable) return 'paused'
    if (s.handoff && windows.some((w) => w.usedPercent >= 100)) return 'full'
    if (s.stopAt50 && windows.some((w) => w.kind === 'weekly' && w.usedPercent >= 50)) return 'paused'
    return 'ok'
  }

  private limit(host: string, agent: string) {
    const { handoff, routing } = this.settings()
    return (
      handoff &&
      this.fresh(host, agent)?.find((w) => w.usedPercent >= (w.kind === 'monthly' ? 100 : (routing?.[w.kind] ?? 100)))
    )
  }

  private ready(host: string, target: Engine, available: string[]) {
    return (
      !isRetiredAgent(target) &&
      available.includes(target) &&
      !!this.seen.get(host)?.engines.find((e) => e.engine === target)?.updatedAt &&
      !!this.fresh(host, target)?.length &&
      this.allowance(host, target) === 'ok' &&
      !this.limit(host, target)
    )
  }
  private readable() {
    const s = this.settings()
    if (s.unreadable) throw new Error('Usage limits could not be read. Choose them again in Settings.')
    return s
  }
  route(host: string, agent: string, available: string[], pinned = false, model?: string): Switch | undefined {
    if (isRetiredAgent(agent)) throw new Error('This agent is no longer available. Choose another agent.')
    const r = this.readable().routing
    const state = this.allowance(host, agent)
    const reason = this.limit(host, agent)
    if (!reason && state === 'ok') return
    const why = reason ? reason.kind + ' ' + reason.usedPercent + '%' : 'weekly ≥ 50%'
    const stop = (): never => {
      const msg = agent + ' · ' + why + '. Choose another engine or wait for the limit to reset.'
      this.log('usage hold ' + host + ' ' + msg)
      throw new Error(msg)
    }
    if (pinned || this.failed.has(host) || state === 'paused' || !r) return stop()
    const fallback = r.model
    if (
      state !== 'full' &&
      fallback?.engine === agent &&
      model === fallback.from &&
      model !== fallback.to &&
      available.includes(agent)
    ) {
      return {
        agent: fallback.engine,
        model: fallback.to,
        notice: agent + ' ' + model + ' → ' + fallback.to + ' · ' + why,
      }
    }
    const index = r.order.findIndex((x) => x === agent)
    const target = r.order[index + 1]
    if (!r.consent || index < 0 || !target || !this.ready(host, target, available)) return stop()
    return { agent: target, notice: agent + ' → ' + target + ' · ' + why }
  }
  announce(host: string, choice: Switch | undefined) {
    if (!choice) return
    this.log('usage switch ' + host + ' ' + choice.notice)
    this.notify(choice.notice, this.settings().routing?.notify !== false)
  }
}
