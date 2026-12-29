import type { AgentSummary, AgentModel, AgentServerMessage, ClientMessage } from '@pitter/protocol'

export type AutomationChat = Pick<
  AgentSummary,
  'hostId' | 'sessionId' | 'worktreeId' | 'agent' | 'model' | 'effort'
> & { permissionMode?: 'ask' }
type Identity = { hostId: string; requestId: string }
export type AutomationMessage = Identity & { sessionId: string; text: string }
export type AutomationWait = Identity & { timeoutMs: number }
export type AutomationResult = {
  sessionId: string
  status: 'queued' | 'turn_running' | 'done' | 'failed' | 'uncertain' | 'canceled'
  turnId?: string
  blockedOn?: 'permission'
  text?: string
}

type Command<T extends string> = Extract<ClientMessage, { type: T }>
type TakeFiles = () => { name: string; bytes: Buffer }[]

export interface LocalSessionPort {
  list(hostId: string): AgentSummary[]
  snapshot(hostId: string, sessionId: string): Extract<AgentServerMessage, { type: 'agent.snapshot' }>
  available(includeDisabled?: boolean): Promise<string[]>
  models(agent: string): Promise<AgentModel[]>
  create(m: Command<'agent.create'>, take?: TakeFiles, text?: () => string): Promise<string>
  send(m: Command<'agent.send'>, take?: TakeFiles, text?: () => string): Promise<void>
  stop(m: Command<'agent.stop'>): void
  close(m: Command<'agent.close'>): void
  approve(m: Command<'agent.approve'>): void
  ensureAutomation(m: AutomationChat): Promise<AgentSummary>
  submitAutomation(m: AutomationMessage): Promise<{ sessionId: string; status: 'queued' | 'submitted' }>
  waitAutomation(m: AutomationWait): Promise<AutomationResult>
  dispose(): void
}
