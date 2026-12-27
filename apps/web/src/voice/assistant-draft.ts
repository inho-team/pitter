import type { PitterStore } from '../api/store.js'

export type DraftTarget = Pick<PitterStore, 'draftAssistant'>

// Only the reviewed assistant destination reaches this boundary. Never fall back to another destination.
export function offerDictationDraft(store: DraftTarget, text: string) {
  try {
    return store.draftAssistant(text)
  } catch {
    return false
  }
}
