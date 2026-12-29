import { TrendsSettings, trendCatalog, type TrendsState, type TrendsChange, type TrendQuery } from '@pitter/protocol'
import type { SettingsStore } from '../storage/assistant-rules.js'
import { cards, included, stale } from './cards.js'
import { FeedFailure, fetchTrends } from './rss.js'

const key = 'pitter.trends'
const blank = (): TrendsSettings['countries'][string] => ({
  enabled: false,
  items: [],
  fetchedAt: null,
  lastAttemptAt: null,
  nextAttemptAt: null,
  error: null,
  failures: 0,
  includeKeywords: [],
  excludeKeywords: [],
})
const delay = [2, 5, 15, 60]
export class TrendsService {
  private data: TrendsSettings
  private timer?: ReturnType<typeof setInterval>
  private active: { code: string; controller: AbortController } | undefined
  private next = 0
  private closed = false
  private pending = new Map<string, boolean>()
  private running: Promise<void> | undefined
  private wake: (() => void) | undefined
  constructor(
    private store: SettingsStore,
    private request: typeof fetch = fetch,
  ) {
    const parsed = TrendsSettings.safeParse(store.getSetting(key, null))
    this.data = parsed.success ? parsed.data : { intervalMinutes: 45, countries: {} }
  }
  start(log: (line: string) => void) {
    this.timer = setInterval(() => {
      void this.tick().catch(() => log('Could not save daily search trends.'))
    }, 60000)
    this.timer.unref()
  }
  stop() {
    this.closed = true
    clearInterval(this.timer)
    this.active?.controller.abort()
    this.pending.clear()
    this.wake?.()
  }
  private save() {
    this.store.setSetting(key, this.data)
  }
  state(): TrendsState {
    const { intervalMinutes, countries } = this.data
    return {
      intervalMinutes,
      enabled: Object.values(countries).some((row) => row.enabled),
      countries: trendCatalog().map((country) => {
        const row = countries[country.code] ?? blank()
        const { items, failures: _, ...state } = row
        return {
          ...country,
          ...state,
          stale: stale(row, intervalMinutes),
          excluded: row.enabled ? items.filter((i) => !included(i, row)).length : 0,
        }
      }),
    }
  }
  items(query: TrendQuery) {
    return cards(this.data, query)
  }
  async change(input: TrendsChange) {
    const rows = this.data.countries
    if (input.op === 'refresh') {
      if (!rows[input.code]?.enabled) return
      if (this.due(input.code, true)) {
        this.pending.set(input.code, true)
        // A scheduled collection may take longer than the UI request deadline.
        if (!this.running) await this.drain()
      }
      return this.state()
    } else if (input.op === 'interval') {
      this.data.intervalMinutes = input.minutes
      for (const row of Object.values(rows))
        if (row.fetchedAt !== null && !row.error) row.nextAttemptAt = row.fetchedAt + input.minutes * 60000
    } else if (input.op === 'filters') {
      const row = (rows[input.code] ??= blank())
      row.includeKeywords = input.includeKeywords
      row.excludeKeywords = input.excludeKeywords
    } else {
      for (const code of input.op === 'toggle' ? [input.code] : input.codes) {
        const row = (rows[code] ??= blank())
        row.enabled = input.enabled
        if (!row.enabled) {
          this.pending.delete(code)
          if (this.active?.code === code) this.active.controller.abort()
        }
      }
    }
    this.save()
    return this.state()
  }
  private due(code: string, manual: boolean) {
    const row = this.data.countries[code]
    if (!row?.enabled || row.error === 'unsupported' || this.closed) return false
    if (row.lastAttemptAt !== null && row.lastAttemptAt + 60000 > Date.now()) return false
    return (manual && !row.error) || (row.nextAttemptAt ?? 0) <= Date.now()
  }
  tick() {
    if (this.running) return this.running
    // Bound each round and prefer countries that have waited longest.
    const rows = this.data.countries
    for (const code of Object.keys(rows)
      .filter((code) => this.due(code, false))
      .sort((a, b) => (rows[a]!.lastAttemptAt ?? 0) - (rows[b]!.lastAttemptAt ?? 0))
      .slice(0, 10))
      this.pending.set(code, false)
    return this.drain()
  }
  private drain() {
    return (this.running ??= this.run().finally(() => {
      this.running = undefined
    }))
  }
  private async run() {
    while (this.pending.size && !this.closed) {
      const [code, manual] = this.pending.entries().next().value!
      this.pending.delete(code)
      if (!this.due(code, manual)) continue
      if (this.next > Date.now())
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, this.next - Date.now())
          this.wake = () => {
            clearTimeout(timer)
            resolve()
          }
        })
      if (this.due(code, manual)) await this.collect(code)
    }
  }
  private async collect(code: string) {
    const row = this.data.countries[code]!
    const controller = new AbortController()
    this.active = { code, controller }
    row.lastAttemptAt = Date.now()
    this.next = Date.now() + 1000 + Math.floor(Math.random() * 501)
    try {
      const items = await fetchTrends(code, controller.signal, this.request)
      if (controller.signal.aborted) return
      row.items = items
      row.fetchedAt = Date.now()
      row.nextAttemptAt = row.fetchedAt + this.data.intervalMinutes * 60000
      row.error = null
      row.failures = 0
    } catch (error) {
      if (controller.signal.aborted) return
      const failure = error instanceof FeedFailure ? error : new FeedFailure(0)
      row.error =
        failure.status === 400 ? 'unsupported' : [302, 429].includes(failure.status) ? 'limited' : 'unavailable'
      const minutes = delay[Math.min(row.failures++, delay.length - 1)]!
      row.nextAttemptAt = row.error === 'unsupported' ? null : Math.max(failure.retryAt, Date.now() + minutes * 60000)
    } finally {
      this.active = undefined
      if (!this.closed) this.save()
    }
  }
}
