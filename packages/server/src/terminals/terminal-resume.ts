import { ResumeArgv, resumeArgv, type ClientMessage, type ServerMessage } from '@pitter/protocol'
import { savedResumes, saveResume } from '../storage/terminal-resume.js'
import type { Store } from '../storage/store.js'
import type { DaemonLinks } from '../hosts/daemon-links.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { bareTerminalId, isDaemonTerminal, isSshTerminal, TERMINAL_PREFIX } from '../shared/terminal-id.js'

export class TerminalResume {
  constructor(private readonly opts: { store?: Store; daemons: DaemonLinks; hosts: HostsService; deps: OrcaDeps }) {}
  remember(hostId: string, terminalId: string, worktreeId: string, agent: string, id: string) {
    const { store } = this.opts
    const argv = resumeArgv(agent, id)
    if (!store || !argv) return
    saveResume(store, { hostId, terminalId, worktreeId, argv })
  }

  async handle(m: Extract<ClientMessage, { type: 'terminal.resume' }>): Promise<ServerMessage> {
    const { hostId, terminalId, reqId, action } = m
    const launch = await this.find(hostId, terminalId)
    const result = { v: 1, type: 'terminal.resumeResult', reqId, available: !!launch } as const
    if (action === 'check') return result
    if (!launch) throw new Error('This terminal cannot be resumed.')
    return { ...result, made: await launch() }
  }

  private async find(hostId: string, terminalId: string) {
    const { hosts, deps, store, daemons } = this.opts
    if (isSshTerminal(terminalId)) return
    if (isDaemonTerminal(terminalId)) {
      const daemon = daemons.get(hostId)
      const session = daemon?.sessions.find((s) => s.id === bareTerminalId(terminalId))
      const command = ResumeArgv.safeParse(session?.resume).data
      if (!daemon?.terminals || daemon.state !== 'connected' || !command || !session?.worktreeId || session.alive)
        return
      const { worktreeId, cwd, cols, rows } = session
      return async () => {
        const { worktrees } = await hosts.worktrees(hostId)
        if (!worktrees.some((w) => w.id === worktreeId) || daemons.get(hostId) !== daemon)
          throw new Error('The worktree or connection changed.')
        const made = await daemon.create({ worktreeId, cwd, cols, rows, command })
        return { terminalId: TERMINAL_PREFIX + made.id, worktreeId }
      }
    }
    const row = savedResumes(store).find((r) => r.hostId === hostId && r.terminalId === terminalId)
    if (!row) return
    const conn = hosts.connection(hostId)
    const { terminals, truncated } = await deps.listTerminalsPage(conn)
    const old = terminals.find((t) => t.handle === terminalId)
    if (old ? old.live || old.worktreeId !== row.worktreeId : truncated) return
    const { worktreeId, argv } = row
    return async () => {
      if (hosts.connection(hostId) !== conn) throw new Error('The connection changed.')
      // Orca exposes only a command string. Serialize the fixed tuple, never terminal output or user text.
      const { handle } = await deps.createTerminal(conn, worktreeId, argv[0], argv.join(' '))
      this.remember(hostId, handle, worktreeId, argv[0], argv[2])
      return { terminalId: handle, worktreeId }
    }
  }
}
