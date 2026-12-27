import { occurs, type ScheduleItem } from '@pitter/protocol'
import type { SettingsStore } from '../hosts/settings-routes.js'
import { isPaused, readRules } from '../storage/assistant-rules.js'

type Ledger = { day: string; sent: string[] }
export function assistantAlerts(
  store: SettingsStore,
  day: string,
  time: string,
  items: ScheduleItem[],
  notify: (text: string, kind?: 'digest' | 'upcoming') => void,
) {
  const { enabled, upcoming, digest, from, until, at, limit } = readRules(store)
  if (!enabled || isPaused(store, day)) return
  if (from <= until ? time >= from && time < until : time >= from || time < until) return
  const key = 'assistant.alertLedger'
  const ledger = store.getSetting<Ledger>(key, { day, sent: [] })
  const sent = ledger.day === day ? ledger.sent : []
  if (sent.length >= limit) return
  const today = items.filter((x) => occurs(x, day) && !x.done.includes(day) && x.time > time)
  const emit = (id: string, kind: 'digest' | 'upcoming', detail: string) => {
    if (sent.includes(id) || sent.length >= limit) return
    sent.push(id)
    store.setSetting(key, { day, sent })
    notify(detail, kind)
  }
  if (digest && at === time) emit('digest', 'digest', String(today.length))
  if (!upcoming) return
  const next = new Date(Date.parse(day + 'T' + time + ':00Z') + 15 * 60_000).toISOString()
  const slot = next.slice(11, 16)
  const date = next.slice(0, 10)
  if (items.some((x) => x.time === slot && occurs(x, date) && !x.done.includes(date))) emit(slot, 'upcoming', slot)
}
