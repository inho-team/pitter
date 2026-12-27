import { ApiFailure } from '../api/api-failure.js'
import { memoryCommand } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import type { Translate } from '../i18n/index.js'

export const ASSISTANT_DICTATION = 'pitter:assistant-dictation'
export type AssistantDictation = CustomEvent<{ text: string }>

/** The desktop bridge owns subscription lifetime. No send or approval is implied. */
export function reviewAssistantDictation(store: Pick<PitterStore, 'draftAssistant'>, event: AssistantDictation) {
  const text = event.detail?.text
  return typeof text === 'string' && store.draftAssistant(text)
}

export async function handleMemory(
  store: Pick<PitterStore, 'personal' | 'notify'>,
  command: NonNullable<ReturnType<typeof memoryCommand>>,
  t: Translate,
) {
  try {
    await store.personal(command)
    store.notify(t(command.op === 'remember' ? 'assistant.saved' : 'assistant.forgot'), 'info')
    return true
  } catch (e) {
    store.notify(e instanceof ApiFailure && e.error.code === 'limit_reached' ? t('assistant.full') : e)
    return false
  }
}
