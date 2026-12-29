import { isRetiredAgent, type PermissionMode } from '@pitter/protocol'
import { randomUUID } from 'node:crypto'
import { orca } from './orca-runtime.js'

/** Reserve the same journal key that the user message will have when it arrives on the stream. */
export function prepareTurn(sessionId?: string) {
  const messageId = sessionId ? orca.createStructuredAgentSessionOperationId(() => randomUUID()) : randomUUID()
  return { sessionId: sessionId ?? `krill-${randomUUID()}`, messageId, turnId: `orca:${encodeURIComponent(messageId)}` }
}
export type SessionPicks = {
  model?: string | undefined
  effort?: string | undefined
  permissionMode?: PermissionMode | undefined
}

/** Options for a new session. If no model was chosen, keeps the device's default model and only adds the permission. */
export function createOptions(a: SessionPicks & { agent: string }) {
  if (isRetiredAgent(a.agent)) throw new Error('Unsupported agent.')
  const options: Record<string, string> = {}
  if (a.model) options.model = a.model
  if (a.effort) options.effort = a.effort
  const replaces = Object.keys(options).length > 0
  if (a.agent === 'antigravity') options.permissionMode = 'ask'
  else if (a.permissionMode) options.permissionMode = a.permissionMode
  return {
    ...(replaces ? { optionsMode: 'replace-model-selection' as const } : {}),
    ...(Object.keys(options).length ? { options } : {}),
  }
}
