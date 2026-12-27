import { editFacts, defaultRules, type PersonalState } from '@pitter/protocol'
import type { PitterClient } from './client.js'
export function mockPersonal(): PitterClient['teams']['personal'] {
  const state: PersonalState = { facts: [], rules: defaultRules, paused: false, zone: 'UTC' }
  return async (change) => {
    if (change?.op === 'rules') state.rules = change.rules
    else if (change?.op === 'pause') state.paused = change.paused
    else if (change) {
      const next = editFacts(state.facts, change, Date.now(), () => crypto.randomUUID())
      if (!next) throw new Error('Check the memory entry.')
      state.facts = next
    }
    return structuredClone(state)
  }
}
