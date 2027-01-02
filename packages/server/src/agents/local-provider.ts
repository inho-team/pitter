import { profileEnvironment, type ProfileHome } from '../hosts/local-profile-files.js'
import type { AgentQuestion, AgentAnswer, AgentItem, AgentModel, UsageWindow } from '@pitter/protocol'

export type ProviderTurn = {
  waitKey?: string
  profile?: ProfileHome
  mcpServers?: { name: string; url: string }[]
  cwd: string
  sessionId: string
  dataDir?: string
  visualDir?: string
  providerId?: string
  model?: string
  effort?: string
  text: string
  files: { name: string; path: string; image: boolean }[]
  signal: AbortSignal
  forceSignal?: AbortSignal
  question?(id: string, questions: AgentQuestion[]): Promise<AgentAnswer[]>
  // Persist before sending any user text. Reject an unexpected resume identity.
  connected(providerId: string): void
  started(turnId: string): void
  // Each update contains the complete item, including a monotonically increasing revision.
  item(item: AgentItem): void
  approve(item: AgentItem, toolId?: string): Promise<string>
  quota?(windows: UsageWindow[]): void
  usage(tokens: { input: number; output: number }): void
}

export interface LocalProvider {
  readonly id: string
  readQuota?(profile?: ProfileHome): Promise<UsageWindow[]>
  available(profile?: ProfileHome): Promise<boolean>
  models?(profile?: ProfileHome): Promise<AgentModel[]>
  // Resolve only at the end of the turn. The session owner enforces ask mode.
  run(turn: ProviderTurn): Promise<void>
}

/** A managed chat must talk to the Pitter instance that launched it. */
export function providerEnvironment(turn?: ProviderTurn, profile = turn?.profile): NodeJS.ProcessEnv {
  const env = profileEnvironment(profile?.())
  if (turn?.visualDir) env.PITTER_CHAT_SCRATCH_DIR = turn.visualDir
  if (turn) env.PITTER_AGENT_SESSION_ID = turn.sessionId
  if (turn?.waitKey) env.PITTER_WAIT_KEY = turn.waitKey
  if (turn?.dataDir) env.PITTER_USER_DATA = turn.dataDir
  return env
}

export function requireAskMode(mode?: string) {
  if (mode !== undefined && mode !== 'ask')
    throw new Error('Auto-approval is not available on this device or account. Choose another permission.')
}

/** Only the ChildProcess returned by this turn's spawn may receive escalation.
 * Never take a pid from a request, a terminal, or saved history. */
export function ownProcess(turn: ProviderTurn | undefined, child: import('node:child_process').ChildProcess) {
  const force = turn?.forceSignal
  if (!force) return
  const terminate = () => {
    if (turn?.signal.aborted && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  child.once('close', () => force.removeEventListener('abort', terminate))
  if (force.aborted) terminate()
  else force.addEventListener('abort', terminate, { once: true })
}
