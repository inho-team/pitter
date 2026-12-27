import { t } from '../i18n'
import type { Lists } from '../state/lists'
import { assistantBot } from '../state/views'

/** What to call the assistant. If the user has not named it, use the word for assistant in the UI language. */
export const assistantName = (l: Lists): string => assistantBot(l).name ?? t('bots.assistant')

const AGENTS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  gemini: 'Gemini',
}
export const agentName = (id: string) => AGENTS[id] ?? id
