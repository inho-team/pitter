import { MaintenanceAction, type Maintenance } from './maintenance.js'
import * as z from 'zod'
import { agentClientMessages, type AgentServerMessage } from './agent.js'
import type { BrowserServerMessage } from './browser.js'
import type { ComputerServerMessage } from './computer.js'
import type { ConnectionServerMessage } from './connection.js'
import type { MailServerMessage } from './mail.js'
import type { KnowledgeServerMessage } from './knowledge.js'
import type { RemoteServerMessage } from './remote.js'
import type { NoteServerMessage } from './review.js'
import type { SceneServerMessage } from './scene.js'
import type { TeamServerMessage } from './team.js'
import type { TicketServerMessage } from './ticket.js'
import type { VideoServerMessage } from './video.js'
import type { WorkflowServerMessage } from './workflow.js'
import type { ActivityEvent, Alert } from './push.js'
import { terminalClientMessages, type TerminalServerMessage } from './terminal.js'

/** Screen → server */
export const ClientMessage = z.discriminatedUnion('type', [
  MaintenanceAction,
  ...terminalClientMessages,
  ...agentClientMessages,
  z.object({ v: z.literal(1), type: z.literal('connection.probe') }),
])
export type ClientMessage = z.infer<typeof ClientMessage>

/** Server → screen */
export type ServerMessage =
  | { v: 1; type: 'maintenance.changed'; state: Maintenance }
  | import('./live.js').LiveMessage
  | { v: 1; type: 'connection.alive' }
  | { v: 1; type: 'approvals.changed'; requests: import('./approval-request.js').ApprovalRequest[] }
  | { v: 1; type: 'activity.changed'; events: ActivityEvent[] }
  | { v: 1; type: 'alert'; alert: Alert }
  | TerminalServerMessage
  | AgentServerMessage
  | BrowserServerMessage
  | ComputerServerMessage
  | RemoteServerMessage
  | NoteServerMessage
  | TeamServerMessage
  | TicketServerMessage
  | WorkflowServerMessage
  | VideoServerMessage
  | KnowledgeServerMessage
  | ConnectionServerMessage
  | MailServerMessage
  | SceneServerMessage

// Approval intent comes from the server's current pending item, never the client's option id.
export function phoneExecution(m: ClientMessage) {
  switch (m.type) {
    case 'terminal.resume':
      return m.action === 'start'
    case 'terminal.quick':
      return !!(m.add || m.change)
    case 'terminal.chat':
      return m.action.kind === 'send'
    case 'agent.queue':
      return m.action.op !== 'remove'
    case 'maintenance.action':
      return m.action === 'new' || m.action === 'backup'
    default:
      return [
        'terminal.open',
        'agent.assistant',
        'agent.create',
        'agent.send',
        'agent.answer',
        'agent.setOption',
        'agent.startTerminal',
        'agent.launchTerminal',
        'agent.forkTerminal',
        'agent.terminal',
        'agent.retryLimit',
      ].includes(m.type)
  }
}

export function needsPhoneGrant(m: ClientMessage) {
  return m.type === 'terminal.input' || m.type === 'agent.approve' || phoneExecution(m)
}

/** Only send a current grant to first-party action endpoints. The server classifies each operation. */
export function phoneMutation(path: string, method?: string) {
  if (!method || method === 'GET' || method === 'HEAD') return false
  return /^\/api\/v1\/(?:ai-slots|channels|hosts|connections|execution|transfers|workflows|runs|tickets|teams|members|assistant|schedule|computer|browser|scenes|video|templates|knowledge|push\/app\/reply)(?:[/?]|$)/.test(
    path,
  )
}
