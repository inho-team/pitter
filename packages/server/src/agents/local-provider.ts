import type { ProfileHome } from '../hosts/local-profile-files.js'
import type { AgentItem, AgentModel } from '@pitter/protocol'

export type ProviderTurn = {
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
  // Persist before sending any user text. Reject an unexpected resume identity.
  connected(providerId: string): void
  started(turnId: string): void
  // Each update contains the complete item, including a monotonically increasing revision.
  item(item: AgentItem): void
  approve(item: AgentItem): Promise<string>
  quota?(windows: import('@pitter/protocol').UsageWindow[]): void
  usage(tokens: { input: number; output: number }): void
}

export interface LocalProvider {
  readonly id: string
  available(profile?: ProfileHome): Promise<boolean>
  models?(profile?: ProfileHome): Promise<AgentModel[]>
  // Resolve only at the end of the turn. The session owner enforces ask mode.
  run(turn: ProviderTurn): Promise<void>
}

/** A managed chat must talk to the Pitter instance that launched it. */
export function providerEnvironment(turn?: ProviderTurn, profile = turn?.profile): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (
      /^(?:ORCA_AGENT_SESSION_ID|ORCA_CHAT_SCRATCH_DIR|PITTER_CHAT_SCRATCH_DIR|PITTER_AGENT_SESSION_ID|PITTER_CONNECTION|KRILL_CONNECTION|KRILL_USER_DATA|PITTER_USER_DATA)$/i.test(
        key,
      )
    )
      delete env[key]
  }
  if (profile) {
    const { engine, path } = profile()
    const key = engine === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'
    const overrides =
      engine === 'codex'
        ? /^(CODEX_HOME|CODEX_API_KEY|OPENAI_API_KEY)$/i
        : /^(CLAUDE_CONFIG_DIR|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)$/i
    for (const k of Object.keys(env)) if (overrides.test(k)) delete env[k]
    env[key] = path
  }
  if (turn?.visualDir) env.PITTER_CHAT_SCRATCH_DIR = turn.visualDir
  if (turn) env.PITTER_AGENT_SESSION_ID = turn.sessionId
  if (turn?.dataDir) env.PITTER_USER_DATA = turn.dataDir
  return env
}

/** Images (HTML) inside an answer are read from the private folder of the session that wrote it. */
export const VISUAL_GUIDE =
  'When an image such as a chart, table or mockup would help the answer be understood, save an HTML file in the PITTER_CHAT_SCRATCH_DIR folder and, in your final answer, write ::pitter-visual{file="file-name.html" title="Title"} on its own line where it should appear. Use static HTML with inline CSS. For images, use <img src="chart.png"> with a PNG, JPEG, GIF or WebP file in the same folder. If the folder is unavailable or read-only, put the HTML in a fenced code block marked pitter-visual instead.'

export function providerPrompt(turn: ProviderTurn) {
  if (!turn.visualDir) return turn.text
  const guide = turn.text.includes(VISUAL_GUIDE) ? '' : VISUAL_GUIDE + '\n'
  return guide + 'PITTER_CHAT_SCRATCH_DIR for this reply: ' + JSON.stringify(turn.visualDir) + '\n\n' + turn.text
}
