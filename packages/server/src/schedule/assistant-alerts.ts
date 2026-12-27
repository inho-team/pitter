import { briefingCounts, type BriefingSources } from './briefing.js'
import {
  type BriefingCounts,
  defaultQuiet,
  occurs,
  quietTime,
  type ReminderKind,
  type ScheduleItem,
} from '@pitter/protocol'
import { dayOf, isPaused, readRules, sharedSettings, snoozes, type SettingsStore } from '../storage/assistant-rules.js'
import type { AssistantTriggers } from './assistant-triggers.js'

export type Notify = (text: string, kind?: ReminderKind, briefing?: BriefingCounts) => void
type Ledger = { day: string; sent: string[]; last?: number; upcoming?: string[] }
const key = 'assistant.alertLedger'
function upcoming(items: ScheduleItem[], now: Date, muted: Record<string, number>, slots: string[], sent: string[]) {
  const end = new Date(now.getTime() + 900000)
  for (const date of new Set([dayOf(now), dayOf(end)])) {
    for (const item of items) {
      if (!item.time || muted['event:' + item.id] || !occurs(item, date) || item.done.includes(date)) continue
      const start = new Date(date + 'T' + item.time)
      const id = date + 'T' + item.time
      if (start > now && start <= end && !slots.includes(id) && !sent.includes(item.time))
        return { id, time: item.time }
    }
  }
}

// Catch up only the most recent due briefing. Equal times share the morning slot.
function dueBriefing(rules: ReturnType<typeof readRules>, time: string) {
  const morning = rules.digest && time >= rules.at
  const eveningAt = rules.eveningAt ?? '20:00'
  const evening = rules.evening && time >= eveningAt
  if (morning && (!evening || rules.at >= eveningAt)) return 'digest'
  if (evening) return 'evening'
}

export function assistantAlerts(
  store: SettingsStore,
  day: string,
  time: string,
  items: ScheduleItem[],
  notify: Notify,
  now = new Date(day + 'T' + time),
  triggers?: AssistantTriggers,
  sources?: BriefingSources,
) {
  const rules = readRules(store)
  const muted = snoozes(store, now.getTime())
  const old = store.getSetting<Ledger>(key, { day, sent: [] })
  const sent = old.day === day ? [...old.sent] : []
  const slots = (old.upcoming ?? []).filter((id) => id.slice(0, 10) >= day)
  let available =
    rules.enabled &&
    !isPaused(store, day) &&
    !quietTime(sharedSettings(store).notify.quiet ?? defaultQuiet, now) &&
    sent.length < rules.limit &&
    now.getTime() - (old.last ?? -Infinity) >= 60000
  function emit(kind: ReminderKind, detail: string, id: string) {
    if (!available || muted[kind]) return false
    available = false
    sent.push(id)
    store.setSetting(key, { day, sent, last: now.getTime(), upcoming: slots })
    if (kind === 'digest' && sources) {
      const total = items.filter((x) => occurs(x, day)).length
      const started = Date.now()
      void briefingCounts(day, total, sources).then((counts) => {
        if (sources.signal?.aborted) return
        // Advance the scheduler's clock by the time spent waiting for mail and calendar.
        const delivery = new Date(now.getTime() + (Date.now() - started))
        if (dayOf(delivery) !== day) return
        const current = readRules(store)
        if (
          current.enabled &&
          sent.length <= current.limit &&
          current[id === 'digest' ? 'digest' : 'evening'] &&
          !isPaused(store, day) &&
          !snoozes(store, delivery.getTime()).digest &&
          !quietTime(sharedSettings(store).notify.quiet ?? defaultQuiet, delivery)
        )
          notify(String(total), kind, counts)
      })
    } else notify(detail, kind)
    return true
  }
  const id = dueBriefing(rules, time)
  if (available && id && !sent.includes(id)) {
    const count = items.filter((x) => occurs(x, day) && !x.done.includes(day) && x.time > time).length
    emit('digest', String(count), id)
  }
  if (available && !muted.upcoming && rules.upcoming) {
    const slot = upcoming(items, now, muted, slots, sent)
    if (slot) {
      slots.push(slot.id)
      emit('upcoming', slot.time, slot.id)
    }
  }
  triggers?.tick(
    store,
    now.getTime(),
    rules,
    (kind, count, limit) => sent.filter((id) => id === kind).length < limit && emit(kind, String(count), kind),
  )
}
