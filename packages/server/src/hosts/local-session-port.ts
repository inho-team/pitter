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
  slots?: {
    status(host: string): import('@pitter/protocol').SlotStatus
    change(host: string, action: import('@pitter/protocol').SlotAction): boolean
    wait(key: string, reason: import('@pitter/protocol').SlotWait, result: Promise<void>): Promise<void>
  }
  providerId?(hostId: string, sessionId: string): string | undefined
  providerBusy?(hostId: string, agent: string, providerId: string): boolean
  image?(
    hostId: string,
    sessionId: string,
    itemId: string,
    index: number,
  ): Promise<import('@pitter/protocol').AgentImage>
  list(hostId: string): AgentSummary[]
  snapshot(hostId: string, sessionId: string): Extract<AgentServerMessage, { type: 'agent.snapshot' }>
  available(includeDisabled?: boolean): Promise<string[]>
  models(agent: string): Promise<AgentModel[]>
  create(m: Command<'agent.create'>, take?: TakeFiles, text?: () => string): Promise<string>
  send(m: Command<'agent.send'>, take?: TakeFiles, text?: () => string, directTurn?: boolean): Promise<void>
  stop(m: Command<'agent.stop'>): void
  close(m: Command<'agent.close'>): void
  approve(m: Command<'agent.approve'>): void
  ensureAutomation(m: AutomationChat): Promise<AgentSummary>
  submitAutomation(m: AutomationMessage): Promise<{ sessionId: string; status: 'queued' | 'submitted' }>
  waitAutomation(m: AutomationWait): Promise<AutomationResult>
  dispose(): void
}

export interface TerminalSessionPort extends LocalSessionPort {
  admitted(m: Command<'agent.send'>): string | undefined
  subscribe(fn: (event: Extract<AgentServerMessage, { type: 'agent.items' | 'agent.ended' }>) => void): () => void
  stopAutomation(m: AutomationMessage): void
  submitAutomation(
    m: AutomationMessage,
    guard?: () => void,
  ): Promise<{ sessionId: string; status: 'queued' | 'submitted' }>
}
