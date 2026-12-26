import { defaultRules, type AssistantRules } from '@pitter/protocol'
import type { Store } from './store.js'
export type SettingsStore = Pick<Store, 'getSetting' | 'setSetting'>
export const preferences = 'assistant.alerts'
export const paused = 'assistant.pause'
export const dayOf = (now: Date) =>
  [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
export const readRules = (store: SettingsStore) => store.getSetting<AssistantRules>(preferences, defaultRules)
export const isPaused = (store: SettingsStore, day: string) => store.getSetting(paused, '') === day
