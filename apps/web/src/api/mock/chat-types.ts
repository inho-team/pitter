import type { AgentItem, AgentQueue } from '@pitter/protocol'

/** 화면 시험용 대화. 주소의 chat= 값으로 고른다. 없으면 시안의 견본 대화를 쓴다. */
export type MockChat = {
  demo?: { key: string; lang: 'ko' | 'en' }
  delivery?: 'delayed' | 'unconfirmed' | 'lost-enter' | 'late-enter'
  claudeTerminal?: boolean
  terminalAttention?: boolean
  terminalWork?: 'working' | 'attention' | 'unknown'
  terminalOutput?: string
  cwd?: string
  echoInput?: boolean
  live?: 'live' | 'live-end'
  promptSuggestion?: { id: string; text: string }
  startedAt?: number
  paged?: number
  items: AgentItem[]
  working: boolean
  queue?: AgentQueue
}
