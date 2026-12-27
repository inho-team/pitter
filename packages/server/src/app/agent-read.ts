import {
  workspaceSkills,
  agentCommands,
  olderAgentPage,
  readToolOutput,
  type OrcaConnection,
} from '@pitter/orca-client'
import type { ClientMessage } from '@pitter/protocol'
import { historyBudget } from '../agents/history-budget.js'
import type { AgentRelay } from '../agents/agent-relay.js'
import type { Viewer } from '../terminals/terminal-relay.js'

export async function readAgent(
  agents: AgentRelay,
  viewer: Viewer,
  target: { conn: OrcaConnection; capabilities: readonly string[] },
  a: Extract<ClientMessage, { type: 'agent.toolOutput' | 'agent.skills' | 'agent.commands' | 'agent.older' }>,
) {
  const { send } = viewer
  const { conn, capabilities } = target
  switch (a.type) {
    case 'agent.toolOutput': {
      const output = capabilities.includes('agent-session.item-detail.v1')
        ? await readToolOutput(conn, a.sessionId, a.itemId, a.revision)
        : agents.cachedOutput(viewer, a.hostId, a.sessionId, a.itemId, a.revision)
      send({
        v: 1,
        type: 'agent.toolResult',
        reqId: a.reqId,
        hostId: a.hostId,
        sessionId: a.sessionId,
        itemId: a.itemId,
        revision: a.revision,
        output,
      })
      return
    }
    case 'agent.skills': {
      const catalog = await workspaceSkills(conn, a.worktreeId, a.agent)
      send({ ...a, type: 'agent.skillsResult', catalog })
      return
    }
    case 'agent.commands': {
      const catalog = await agentCommands(conn, a.sessionId)
      send({
        v: 1,
        type: 'agent.commandsResult',
        reqId: a.reqId,
        hostId: a.hostId,
        sessionId: a.sessionId,
        catalog,
      })
      return
    }
    case 'agent.older': {
      const page = await agents.older(viewer, a.hostId, a.sessionId, a.cursor.epoch, () =>
        olderAgentPage(conn, a.sessionId, a.cursor, a.limit, a.fromSequence),
      )
      send(
        historyBudget(
          {
            v: 1 as const,
            type: 'agent.olderPage' as const,
            hostId: a.hostId,
            sessionId: a.sessionId,
            reqId: a.reqId,
            ...page,
          },
          a.cursor.epoch,
        ),
      )
      return
    }
  }
}
