import {
  snoozeExpiry,
  changesLimits,
  defaultQuiet,
  mergeSettings,
  unreadableLimits,
  type PitterSettings,
  type SettingsPatch,
  readStoredSettings,
  type PersonalChange,
  defaultRules,
  type AssistantRules,
} from '@pitter/protocol'
import { savedOr } from './settings.js'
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

const shared = 'pitter.settings'
/** What stands in for settings that cannot be read. Nothing is sent out, and the limits on AI work count as unreadable. */
const closed = {
  notify: { level: 'minimal' },
  nativeChatLinkPreviews: false,
  nativeChatPromptSuggestions: false,
  usage: null,
}
function stored(store: SettingsStore): object | null {
  const saved = savedOr<unknown>(store, shared, null, closed)
  return saved === null || (typeof saved === 'object' && !Array.isArray(saved)) ? saved : closed
}

/** The limits that decide whether AI work may start. A damaged limit stops the work instead of falling back to the default. */
export function usageLimits(store: SettingsStore): PitterSettings['usage'] & { unreadable: boolean } {
  const { usage } = sharedSettings(store)
  const damaged = unreadableLimits(stored(store))
  // Routing applies only while the limits do.
  const unreadable = 'handoff' in damaged || 'stopAt50' in damaged || ('routing' in damaged && usage.handoff)
  return { ...usage, unreadable }
}

/** Saves a change. Unreadable limits are kept as they are until the user chooses a limit again. */
export function changeSettings(store: SettingsStore, patch: SettingsPatch): PitterSettings {
  const next = mergeSettings(sharedSettings(store), patch)
  const damaged = changesLimits(patch) ? {} : unreadableLimits(stored(store))
  store.setSetting(shared, { ...next, usage: { ...next.usage, ...damaged } })
  return next
}

// Explicit shared settings take priority over legacy assistant hours.
export function sharedSettings(store: SettingsStore) {
  const settings = readStoredSettings(stored(store))
  if (settings.notify.quiet) return settings
  const legacy = savedOr<AssistantRules | null>(store, preferences, null, null)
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
