import * as z from 'zod'
import { AGENT_CLIENT_CAPABILITIES } from './agent-session.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const Row = z.object({
  executionHostId: z.literal('local'),
  agent: z.string(),
  sessionId: z.string().min(1),
  title: z.string(),
  filePath: z.string().min(1),
  cwd: z.string(),
  modifiedAt: z.string(),
  updatedAt: z.string().nullish(),
  structuredSession: z.object({ sessionId: z.string(), workspaceId: z.string() }).optional(),
  resumeCommand: z.string().optional(),
  messageCount: z.number(),
  accountHome: z.unknown().optional(),
  accountWslDistro: z.string().nullish(),
  codexHome: z.string().nullish(),
  subagent: z.null().optional(),
})
export type HistoryRow = z.infer<typeof Row>

export async function listPastSessions(conn: OrcaConnection, path: string, force: boolean) {
  const result = await callOrca(
    conn,
    'aiVault.listSessions',
    { limit: 200, scopePaths: [path], scopeOnly: true, force },
    z.object({ sessions: z.array(z.unknown()) }),
    { capabilities: [...AGENT_CLIENT_CAPABILITIES, 'aiVault.chat-rows.v1'], timeoutMs: 150000 },
  )
  // Scope is a discovery hint on older devices. Never return neighboring folders or nested hosts.
  return result.sessions.flatMap((raw) => {
    const row = Row.safeParse(raw).data
    return row?.cwd === path ? [row] : []
  })
}

export async function deletePastSession(conn: OrcaConnection, { agent, sessionId, filePath }: HistoryRow) {
  const result = await callOrca(
    conn,
    'aiVault.deleteSession',
    { agent, sessionId, filePath },
    z.object({ outcome: z.string() }),
  )
  return result.outcome === 'deleted'
}

const Pane = z.object({
  type: z.literal('terminal'),
  parentTabId: z.string(),
  leafId: z.string(),
  agentStatus: z.object({ agentType: z.string(), providerSession: z.object({ id: z.string() }) }),
})
export async function historyPanes(conn: OrcaConnection, worktreeId: string) {
  const frame = await callOrca(
    conn,
    'session.tabs.list',
    { worktree: 'id:' + worktreeId },
    z.object({ worktree: z.literal(worktreeId), tabs: z.array(z.unknown()) }),
  )
  return frame.tabs.flatMap((raw) => {
    const pane = Pane.safeParse(raw).data
    return pane
      ? [
          {
            key: pane.parentTabId + ':' + pane.leafId,
            agent: pane.agentStatus.agentType,
            id: pane.agentStatus.providerSession.id,
          },
        ]
      : []
  })
}
