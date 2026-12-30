import type { ProfileRef } from '../hosts/local-profile-files.js'
import { resumeArgv, type AgentSummary, type ClientMessage, type ResumeArgv } from '@pitter/protocol'
import type { LocalCatalog } from './local-profile-provider.js'
import type { Session } from './local-session-history.js'
import { control } from './local-session-history.js'

type Resume = Extract<ClientMessage, { type: 'agent.terminal' | 'agent.forkTerminal' }>
type Target = Pick<AgentSummary, 'hostId' | 'sessionId'>
type Launch =
  | ResumeArgv
  | ['codex', 'fork', string]
  | ['claude', '--resume', string, '--fork-session']
  | ['claude' | 'codex' | 'agy']
export type AgentTerminals = {
  launch(hostId: string, worktreeId: string, command: Launch, profile?: ProfileRef): Promise<string>
  launchAgent(
    hostId: string,
    worktreeId: string,
    input: { agent: string; text: string; model?: string; effort?: string },
    profile?: ProfileRef,
  ): Promise<{ terminalId: string; delivered: boolean; warning?: string }>
}
export type TerminalBusy = (hostId: string, agent: string, providerId: string) => Promise<boolean>
const occupied = 'This conversation is already open in a terminal.'
const unavailable = 'Open an idle project chat to continue in a terminal.'

/** Only an owned checkpoint can supply a provider id. The socket supplies no command. */
export class LocalTerminalAccess {
  private readonly launching = new Set<string>()
  constructor(
    private readonly options: {
      resolve(host: string, worktree: string): string | Promise<string>
      providerBusy?: TerminalBusy
    },
    private readonly sessions: ReadonlyMap<string, Session>,
    private readonly catalog: LocalCatalog,
    private readonly idle: (m: Target) => Session,
  ) {}

  providerBusy(host: string, agent: string, id: string) {
    for (const s of this.sessions.values()) {
      if (s.summary.hostId === host && s.summary.agent === agent && s.providerId === id)
        return control(s).working || s.phase === 'uncertain' || !!s.queue?.messages.length || !!s.limit
    }
    return false
  }

  checkLaunch(sessionId: string) {
    if (this.launching.has(sessionId)) throw new Error(occupied)
  }

  async writable(s: Session) {
    const { hostId, sessionId, agent } = s.summary
    if (s.providerId && (await this.options.providerBusy?.(hostId, agent, s.providerId))) throw new Error(occupied)
    this.checkLaunch(sessionId)
  }

  async validate(input: Pick<AgentSummary, 'agent' | 'model' | 'effort'>) {
    return this.catalog.terminal(input)
  }

  async resume(m: Resume, terminals: AgentTerminals, check: () => void) {
    const s = this.idle(m)
    const { hostId, sessionId } = m
    const { agent, worktreeId } = s.summary
    const command = s.providerId && resumeArgv(agent, s.providerId)
    if (!command || s.queue?.messages.length || s.limit || worktreeId.startsWith('bot::') || !this.options.providerBusy)
      throw new Error(unavailable)
    this.checkLaunch(sessionId)
    this.launching.add(sessionId)
    try {
      const profile = await this.catalog.terminal({ agent }, s)
      if (await this.options.providerBusy(hostId, agent, command[2])) throw new Error(occupied)
      if (s.cwd !== (await this.options.resolve(hostId, worktreeId)) || this.idle(m) !== s) throw new Error(unavailable)
      check()
      const argv: Launch =
        m.type === 'agent.terminal'
          ? command
          : command[0] === 'codex'
            ? ['codex', 'fork', command[2]]
            : ['claude', '--resume', command[2], '--fork-session']
      return await terminals.launch(hostId, worktreeId, argv, ...(profile ? [profile] : []))
    } finally {
      this.launching.delete(sessionId)
    }
  }
}
