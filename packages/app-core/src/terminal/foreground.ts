import type { TerminalForegroundEvent, TreeRepo, TreeTerminal } from '@pitter/protocol'

export function terminalForegroundText(terminal: TreeTerminal | undefined, compact = false): string {
  const foreground = terminal?.foreground
  const cwd = foreground?.cwd ?? terminal?.lastCwd
  const folder =
    compact && cwd && !/^[A-Za-z]:[\\/]+$/.test(cwd)
      ? cwd
          .split(cwd.startsWith('/') ? '/' : /[\\/]/)
          .filter(Boolean)
          .at(-1)
      : cwd
  return [foreground?.name, folder ?? cwd].filter(Boolean).join(' · ')
}

export function applyTerminalForeground(repos: TreeRepo[], event: TerminalForegroundEvent): TreeRepo[] {
  for (const [i, repo] of repos.entries()) {
    for (const [j, worktree] of repo.worktrees.entries()) {
      const k = worktree.terminals.findIndex((terminal) => terminal.id === event.terminalId)
      if (k < 0) continue
      const terminals = worktree.terminals.slice()
      terminals[k] = {
        ...worktree.terminals[k]!,
        foreground: event.foreground,
        lastCwd: event.lastCwd,
      }
      const worktrees = repo.worktrees.slice()
      worktrees[j] = { ...worktree, terminals }
      const updated = repos.slice()
      updated[i] = { ...repo, worktrees }
      return updated
    }
  }
  return repos
}

/** Keep live updates that could otherwise be overwritten by a list request already in flight. */
export class TerminalForegroundDuringTreeRead {
  private readonly reads = new Map<string, Map<string, TerminalForegroundEvent>>()

  begin(hostId: string) {
    const changes = new Map<string, TerminalForegroundEvent>()
    this.reads.set(hostId, changes)
    return (repos?: TreeRepo[]) => {
      if (this.reads.get(hostId) === changes) this.reads.delete(hostId)
      if (!repos) return undefined
      for (const event of changes.values()) repos = applyTerminalForeground(repos, event)
      return repos
    }
  }

  record(event: TerminalForegroundEvent) {
    this.reads.get(event.hostId)?.set(event.terminalId, event)
  }
}
