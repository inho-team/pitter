import type { Session } from '@pitter/daemon/protocol'
import type { TreeRepo, TreeTerminal } from '@pitter/protocol'
import { TERMINAL_PREFIX } from './daemon-links.js'
import { terminalForeground } from './terminal-foreground.js'

type TreeSession = Session & { paneTitle?: string; parent?: string | undefined }
export const daemonTerminal = (s: TreeSession, foreground = true): TreeTerminal => ({
  id: TERMINAL_PREFIX + s.id,
  title: s.title,
  ...(s.paneTitle ? { paneTitle: s.paneTitle } : {}),
  ...(s.keep ? { keep: true } : {}),
  ...(s.detectTitle ? { detectTitle: true } : {}),
  ...(s.recoveryError ? { recoveryError: s.recoveryError } : {}),
  ...(s.parent ? { parentTerminalId: TERMINAL_PREFIX + s.parent } : {}),
  ...(s.alive ? {} : { ended: true as const }),
  ...(foreground ? terminalForeground(s) : {}),
})

/** Groups daemon terminals that have no worktree to sit in by folder. */
export function looseTerminals(sessions: TreeSession[]): TreeRepo[] {
  if (sessions.length === 0) return []
  const folders = [...new Set(sessions.map((s) => s.cwd))]
  return [
    {
      id: 'krill',
      name: 'krill',
      kind: 'krill',
      worktrees: folders.map((cwd) => ({
        id: TERMINAL_PREFIX + cwd,
        branch: '',
        isMain: false,
        displayName: cwd.split(/[\\/]/).findLast((part) => part !== '') ?? cwd,
        terminals: sessions.filter((s) => s.cwd === cwd).map((s) => daemonTerminal(s)),
      })),
    },
  ]
}
