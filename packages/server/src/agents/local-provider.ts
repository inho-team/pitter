import type { AgentItem, AgentModel } from '@pitter/protocol'

export type ProviderTurn = {
  cwd: string
  sessionId: string
  providerId?: string
  model?: string
  effort?: string
  text: string
  files: { name: string; path: string; image: boolean }[]
  signal: AbortSignal
  // Persist before sending any user text. Reject an unexpected resume identity.
  connected(providerId: string): void
  started(turnId: string): void
  // Each update contains the complete item, including a monotonically increasing revision.
  item(item: AgentItem): void
  approve(item: AgentItem): Promise<string>
  usage(tokens: { input: number; output: number }): void
}

export interface LocalProvider {
  readonly id: string
  available(): Promise<boolean>
  models?(): Promise<AgentModel[]>
  // Resolve only at the end of the turn. The session owner enforces ask mode.
  run(turn: ProviderTurn): Promise<void>
}
