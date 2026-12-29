import { agentNames } from '@pitter/core-runtime/agent-names'
import { t } from '../i18n'
import type { Lists } from '../state/lists'
import { assistantBot } from '../state/views'

/** What to call the assistant. If the user has not named it, use the word for assistant in the UI language. */
export const assistantName = (l: Lists): string => assistantBot(l).name ?? t('bots.assistant')

export const agentName = (id: string) => agentNames[id] ?? id
