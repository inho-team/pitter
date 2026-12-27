import { AGENT_CLIENT_CAPABILITIES } from './agent-session.js'
import { callOrcaRaw, type OrcaConnection } from './rpc.js'
import { transcriptPage } from './transcript-page.js'

/** A bounded, read-only lookup. No live subscription or new session for a notification. */
export async function notificationTail(conn: OrcaConnection, sessionId: string) {
  const response = await callOrcaRaw(
    conn,
    'agentSession.history',
    { sessionId, direction: 'tail', limit: 16 },
    { capabilities: AGENT_CLIENT_CAPABILITIES, timeoutMs: 1500 },
  )
  if (!response.ok) return []
  const page = (response.result as { page?: Record<string, unknown> } | null)?.page
  return page?.sessionId === sessionId ? transcriptPage(page).items : []
}
