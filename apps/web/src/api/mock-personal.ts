import { snoozeExpiry, editFacts, defaultRules, type ConversationSummary, type PersonalState } from '@pitter/protocol'
import type { PitterClient } from './client.js'
export function mockPersonal(summaries: ConversationSummary[] = []): PitterClient['teams']['personal'] {
  const state: PersonalState = { summaries, facts: [], rules: defaultRules, paused: false, zone: 'UTC' }
  return async (change) => {
    if (change?.op === 'rules') state.rules = { ...state.rules, ...change.rules }
    else if (change?.op === 'pause') state.paused = change.paused
    else if (change?.op === 'snooze') {
      state.snoozes ??= {}
      if (change.duration === 'off') delete state.snoozes[change.target]
      else state.snoozes[change.target] = snoozeExpiry(Date.now(), change.duration)
    } else if (change?.op === 'deleteSummary') {
      const i = summaries.findIndex((s) => s.id === change.id)
      if (i >= 0) summaries.splice(i, 1)
    } else if (change) {
      const next = editFacts(state.facts, change, Date.now(), () => crypto.randomUUID())
      if (!next) throw new Error('Check the memory entry.')
      state.facts = next
    }
    return structuredClone(state)
  }
}
