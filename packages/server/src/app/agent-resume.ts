import { isRetiredAgent, type ClientMessage } from '@pitter/protocol'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
export function checkRetired(
  watcher: Pick<AgentStatusWatcher, 'find'>,
  a: Extract<ClientMessage, { type: `agent.${string}` }>,
) {
  if (
    'sessionId' in a &&
    a.sessionId &&
    [
      'agent.send',
      'agent.queue',
      'agent.retryLimit',
      'agent.setOption',
      'agent.answer',
      'agent.approve',
      'agent.terminal',
      'agent.forkTerminal',
    ].includes(a.type) &&
    isRetiredAgent(watcher.find(a.hostId, a.sessionId)?.agent ?? '')
  )
    throw new Error('This agent is no longer available. Choose another agent.')
}

/** Builds the CLI resume command from the provider session id (the same way orca's view in terminal does). */
export function resumeCommand(agent: string, providerId: string, fork = false): string | undefined {
  if (!/^[A-Za-z0-9._:][A-Za-z0-9._:-]{0,199}$/.test(providerId)) return undefined
  if (fork) {
    if (agent === 'codex') return `codex fork ${providerId}`
    if (agent === 'claude' || agent === 'grok') return `${agent} --resume ${providerId} --fork-session`
    return undefined
  }
  if (agent === 'claude') return `claude --resume ${providerId}`
  if (agent === 'codex') return `codex resume ${providerId}`
  return undefined
}

export function requireAssistantApproval(mode: string | undefined) {
  if (mode && mode !== 'ask') throw new Error('The assistant requires approval mode.')
}
