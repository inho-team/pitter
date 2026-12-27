import {
  snoozeExpiry,
  defaultQuiet,
  readStoredSettings,
  type PersonalChange,
  defaultRules,
  type AssistantRules,
} from '@pitter/protocol'
import type { Store } from './store.js'
export type SettingsStore = Pick<Store, 'getSetting' | 'setSetting'>
export const preferences = 'assistant.alerts'
export const paused = 'assistant.pause'
export const dayOf = (now: Date) =>
  [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
export const readRules = (store: SettingsStore) => {
  const { from, until } = sharedSettings(store).notify.quiet ?? defaultQuiet
  return { ...defaultRules, ...store.getSetting<AssistantRules>(preferences, defaultRules), from, until }
}
export const isPaused = (store: SettingsStore, day: string) => store.getSetting(paused, '') === day

// Explicit shared settings take priority over legacy assistant hours.
export function sharedSettings(store: SettingsStore) {
  const settings = readStoredSettings(store.getSetting<unknown>('pitter.settings', null))
  if (settings.notify.quiet) return settings
  const legacy = store.getSetting<AssistantRules | null>(preferences, null)
  if (!legacy) return settings
  const { from, until } = legacy
  return { ...settings, notify: { ...settings.notify, quiet: { ...defaultQuiet, from, until } } }
}

const key = 'assistant.snooze'
export function snoozes(store: SettingsStore, now: number) {
  return Object.fromEntries(
    Object.entries(store.getSetting<Record<string, number>>(key, {})).filter(([, until]) => until > now),
  )
}
export function snooze(store: SettingsStore, change: Extract<PersonalChange, { op: 'snooze' }>, now: number) {
  const active = snoozes(store, now)
  if (change.duration === 'off') delete active[change.target]
  else active[change.target] = snoozeExpiry(now, change.duration)
  store.setSetting(key, active)
}
