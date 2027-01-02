import type { ResumeArgv, AgentState } from '@pitter/protocol'
import type { SavedStatus } from './program-status.js'

export type Foreground = { pid: number; name: string; argv: string[]; cwd: string | null }

export type SessionInfo = {
  id: string
  pid: number
  cwd: string
  worktreeId?: string
  shell: string
  /** The window title set by the program. If none, the shell name. */
  title: string
  createdAt: string
  cols: number
  rows: number
  alive: boolean
  exitCode?: number
  /** Some output is missing, or we cannot be sure none is. Once on, it never turns off. */
  gap: boolean
  keep?: boolean
  detectTitle?: boolean
  recoveryError?: string
  resume?: ResumeArgv
  foreground?: Foreground | null
  lastCwd?: string
  /** An OS reset cleared the displayed status before the terminal reported a new prompt. */
  agentInputGuard?: boolean
  /** The status reported by the agent running in this terminal. */
  agent?: AgentState
  /**
   * How many times the agent here was seen going from working to idle or done. It never goes down and is not raised by
   * a restart, a restored screen, a conversation switch or someone looking. Older daemons do not send it.
   */
  completionSeq?: number
}
/** session.json. It is the same session only if the host PID, ptyId and shell PID all match. */
export type SavedSession = Omit<SessionInfo, 'title' | 'agent'> & {
  managedProfile?: { engine: 'codex' | 'claude'; id: string; stamp: string }
  shellPath?: string
  recoverUntil?: number
  resumeKey?: string
  resumeAt?: number
  hostPid: number
  ptyId: number
  /** Last directory reported by the terminal itself. */
  reportedCwd?: string
  /** Raw output byte position where the OS confirmed the shell had returned. */
  agentResetAt?: number
  /** Older daemons send out the values in this file as they are. Uses a name other than agent so stale status does not go out. */
  status?: SavedStatus
}
