import type { AgentItem, AgentModel } from '@pitter/protocol'

export type ProviderTurn = {
  cwd: string
  sessionId: string
  dataDir?: string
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

/** A managed chat must talk to the Pitter instance that launched it. */
export function providerEnvironment(turn?: ProviderTurn): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (
      /^(?:ORCA_AGENT_SESSION_ID|PITTER_AGENT_SESSION_ID|PITTER_CONNECTION|KRILL_CONNECTION|KRILL_USER_DATA|PITTER_USER_DATA)$/i.test(
        key,
      )
    )
      delete env[key]
  }
  if (turn) env.PITTER_AGENT_SESSION_ID = turn.sessionId
  if (turn?.dataDir) env.PITTER_USER_DATA = turn.dataDir
  return env
}
