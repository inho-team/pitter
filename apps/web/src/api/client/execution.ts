import type { AgentItem } from '@pitter/protocol'

type Send = <T>(path: string, init?: RequestInit) => Promise<T>

export type Capability = 'terminal' | 'chat'
export type Project = { hostId: string; worktreeId: string; project: string }
export type Grant = Project & {
  id: string
  name: string
  role: 'listener' | 'caller'
  capabilities: Capability[]
  ports?: number[]
}
export type Access = { grants: Grant[]; projects: Project[] }
type Invitation = { address: string; code: string; id: string }
export type Offer = { invite: Invitation; expiresAt: number }
type Scope = Pick<Project, 'hostId' | 'worktreeId'> & { capabilities: Capability[]; ports?: number[] }
type TerminalChange =
  | { op: 'terminal.open' | 'terminal.resize'; cols: number; rows: number }
  | { op: 'terminal.input'; data: string }
  | { op: 'terminal.close' }
export type Agent = 'antigravity' | 'claude' | 'codex'
type ChatChange =
  | { op: 'chat.start'; agent: Agent; text: string }
  | { op: 'chat.send'; text: string }
  | { op: 'chat.stop' }
  | { op: 'chat.approve'; itemId: string; revision: number; optionId: string }
export type ChatSnapshot = { open: boolean; working: boolean; items: AgentItem[] }
export type TerminalSnapshot = { open: boolean; output: string }
export type ExecutionApi = ReturnType<typeof executionApi>

const base = '/api/v1/execution'
const link = (id: string) => base + '/' + encodeURIComponent(id)
const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })
export function executionApi(ctx: { call: Send; admin: Send }) {
  function command<Snapshot, Change extends TerminalChange | ChatChange>(op: 'terminal.read' | 'chat.read') {
    return (id: string, change?: Change) =>
      (change?.op === 'terminal.input' || change?.op === 'chat.approve' ? ctx.admin : ctx.call)<Snapshot>(
        link(id) + '/command',
        post(change ? { ...change, requestId: crypto.randomUUID() } : { op }),
      )
  }
  return {
    available: () => ctx.call<{ grants: Grant[] }>(base + '/available'),
    status: () => ctx.admin<Access>(base),
    invite: (scope: Scope) => ctx.admin<Offer>(base + '/invite', post(scope)),
    join: (invitation: Invitation) => ctx.admin<Grant>(base + '/join', post(invitation)),
    revoke: (id: string) => ctx.admin<{ ok: true }>(link(id), { method: 'DELETE' }),
    terminal: command<TerminalSnapshot, TerminalChange>('terminal.read'),
    chat: command<ChatSnapshot, ChatChange>('chat.read'),
  }
}
