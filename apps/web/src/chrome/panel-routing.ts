import { shownPane, worktreeOf, type PitterState, type WorktreeRef } from '../api/store.js'

export type Tool = 'files' | 'git' | 'checks' | 'history'
export const workspaceKey = (ref?: WorktreeRef) => JSON.stringify([ref?.hostId, ref?.worktreeId])

export function tabTarget(state: PitterState, id: string): WorktreeRef | undefined {
  const tab = state.tabs.find((t) => t.id === id)
  if (tab?.kind === 'terminal') {
    const pane = shownPane(tab)
    if (!pane) return undefined
    // A new terminal is missing from the tree until the next update.
    const { hostId, terminalId, worktreeId } = pane
    return worktreeOf(state, hostId, terminalId) ?? (worktreeId ? { hostId, worktreeId } : undefined)
  }
  if ((tab?.kind === 'file' || tab?.kind === 'agent') && tab.worktreeId)
    return { hostId: tab.hostId, worktreeId: tab.worktreeId }
  return undefined
}

// A room can span several repositories. Never pick a participant's workspace implicitly.
export function panelTarget(state: PitterState, overview: boolean, view: 'room' | 'threads') {
  if (overview) return view === 'threads' ? state.selectedWorktree : undefined
  return state.activeTabId ? tabTarget(state, state.activeTabId) : state.selectedWorktree
}

export function visibleTools(width: number, tools: Tool[], active: Tool) {
  // Leaves out the collapse button and margins. The current tool stays even when More is opened.
  const room = width - 56
  if (room >= tools.length * 36) return tools
  const n = Math.max(1, Math.floor((room - 32) / 36))
  const first = tools.slice(0, n)
  return first.includes(active) ? first : [...first.slice(0, -1), active]
}

export function panelWorkspace(trees: PitterState['trees'], at?: WorktreeRef) {
  const repo = at && trees[at.hostId]?.find((r) => r.worktrees.some((w) => w.id === at.worktreeId))
  const target = repo?.worktrees.find((w) => w.id === at?.worktreeId)
  return {
    panelRef: target ? at : undefined,
    rootPath: target?.rootPath,
    targetName: repo && target ? repo.name + ' / ' + target.displayName : '',
    supportsGit: !!repo && !repo.folderOnly && repo.kind !== 'krill',
  }
}
