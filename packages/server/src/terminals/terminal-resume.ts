import type { ProfileRef } from '../hosts/local-profile-files.js'
import { ResumeArgv, type ClientMessage, type ServerMessage } from '@pitter/protocol'
import type { DaemonConnection } from '../hosts/daemon-connection.js'
import { bareTerminalId, isDaemonTerminal, TERMINAL_PREFIX } from '../shared/terminal-id.js'
import { LocalTerminals } from './local-terminals.js'

export class TerminalResume {
  constructor(
    private readonly source: (host: string) => LocalTerminals | DaemonConnection | undefined,
    private readonly exclusive: (host: string, command: ResumeArgv, start: () => Promise<string>) => Promise<string>,
  ) {}

  async handle(m: Extract<ClientMessage, { type: 'terminal.resume' }>, guard?: () => void): Promise<ServerMessage> {
    const { hostId, terminalId, reqId, action } = m
    const owner = this.source(hostId)
    const sessions = owner instanceof LocalTerminals ? await owner.list() : owner?.sessions
    const session = isDaemonTerminal(terminalId) && sessions?.find((s) => s.id === bareTerminalId(terminalId))
    const command = session && ResumeArgv.safeParse(session.resume).data
    const result = { v: 1, type: 'terminal.resumeResult', reqId } as const
    if (owner?.state !== 'connected' || !session || session.alive || !session.worktreeId || !command) {
      if (action === 'check') return { ...result, available: false }
      throw new Error('This terminal cannot be resumed.')
    }
    let profile: ProfileRef | undefined
    try {
      if (owner instanceof LocalTerminals) profile = owner.resumeProfile(session.id, command[0])
    } catch (error) {
      if (action === 'check') return { ...result, available: false }
      throw error
    }
    if (action === 'check') return { ...result, available: true }
    const { worktreeId, cwd, cols, rows } = session
    const created = await this.exclusive(hostId, command, async () => {
      guard?.()
      const made =
        owner instanceof LocalTerminals
          ? await owner.create(worktreeId, undefined, command, { cols, rows }, profile)
          : await owner.create({ worktreeId, cwd, cols, rows, command })
      return TERMINAL_PREFIX + made.id
    })
    return { ...result, available: true, made: { terminalId: created, worktreeId } }
  }
}
