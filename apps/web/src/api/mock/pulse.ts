import type { AgentItem } from '@pitter/protocol'
import type { MockChat } from './chat-types.js'
export function pulseChat(user: AgentItem): MockChat {
  const startedAt = Date.now() - 50000
  return {
    working: true,
    startedAt,
    items: [
      { ...user, observedAt: startedAt },
      {
        id: 'read',
        kind: 'tool',
        revision: 1,
        observedAt: startedAt + 1000,
        tool: { name: 'Read', state: 'completed', input: 'notes.md' },
      },
      {
        id: 'search',
        kind: 'tool',
        revision: 1,
        observedAt: startedAt + 5000,
        tool: { name: 'Grep', state: 'completed', input: 'heading' },
      },
      { id: 'edit', kind: 'diff', revision: 1, observedAt: startedAt + 9000, label: 'notes.md' },
    ],
  }
}
