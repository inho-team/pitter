import type { PermissionMode } from '@pitter/protocol'

const groups: { agents: string[]; modes: PermissionMode[] }[] = [
  {
    agents: ['claude', 'antigravity', 'qwen-code', 'devin', 'codebuddy'],
    modes: ['ask', 'accept-edits', 'auto', 'full-access'],
  },
  {
    agents: ['codex', 'copilot', 'kimi', 'goose', 'droid'],
    modes: ['ask', 'auto', 'full-access'],
  },
  {
    agents: ['hermes'],
    modes: ['ask', 'accept-edits', 'full-access'],
  },
  {
    agents: [
      'grok',
      'opencode',
      'opencode2',
      'omp',
      'cursor',
      'kiro',
      'kilo',
      'mimo-code',
      'gemini',
      'cline',
      'dsh',
      'qoder-cn',
    ],
    modes: ['ask', 'full-access'],
  },
]

const modesByAgent = new Map<string, readonly PermissionMode[]>()
for (const { agents, modes } of groups) {
  for (const agent of agents) modesByAgent.set(agent, modes)
}

export function agentPermissionModes(agent: string, capabilities: readonly string[]): PermissionMode[] {
  if (!capabilities.includes('agent-session.permission-modes.v1')) return []
  return modesByAgent.get(agent)?.slice() ?? []
}
