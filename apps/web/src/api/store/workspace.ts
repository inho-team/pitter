import type { TerminalTab, WorktreeRef } from '../store-types.js'
import { transferPane, type TabDrop } from '../../terminal/pane-transfer.js'
import { paneKey } from '../../terminal/pane-layout.js'
import { newId, worktreeOf } from './helpers.js'
import type { StoreContext } from './context.js'

export function workspaceActions(ctx: StoreContext) {
  return {
    selectWorktree: (ref: WorktreeRef) => {
      ctx.layout?.selectionChanged()
      ctx.set({ selectedWorktree: ref })
    },
    /** 지울 워크트리에 딸린 탭. 지운 뒤에는 목록에서 터미널을 찾을 수 없어 먼저 모은다. */
    worktreeTabs: (ref: WorktreeRef): string[] =>
      ctx.state.tabs
        .filter((t) =>
          t.kind === 'terminal'
            ? t.panes.every(
                (p) =>
                  p.hostId === ref.hostId &&
                  worktreeOf(ctx.state, p.hostId, p.terminalId)?.worktreeId === ref.worktreeId,
              )
            : (t.kind === 'agent' || t.kind === 'file') && t.hostId === ref.hostId && t.worktreeId === ref.worktreeId,
        )
        .map((t) => t.id),
    hasWorktree: (ref: WorktreeRef): boolean =>
      (ctx.state.trees[ref.hostId] ?? []).some((r) => r.worktrees.some((w) => w.id === ref.worktreeId)),
    /**
     * 지우는 동안 고른 대상에서 뺀다. Git·파일 패널이 사라지는 폴더를 읽고 오류를 띄우지 않게 한다.
     * 돌려준 함수는 지우지 못했을 때 되돌린다.
     */
    unselectWorktree: (ref: WorktreeRef): (() => void) => {
      const { selectedWorktree: s } = ctx.state
      if (s?.hostId !== ref.hostId || s.worktreeId !== ref.worktreeId) return () => undefined
      ctx.layout?.selectionChanged()
      ctx.set({ selectedWorktree: undefined })
      // 그 사이 사용자가 다른 것을 골랐으면 그대로 둔다.
      return () => !ctx.state.selectedWorktree && ctx.set({ selectedWorktree: s })
    },
    dropPane: (tab: TerminalTab, id: string, drop: TabDrop, commit: boolean): boolean => {
      const pane = tab.panes.find((p) => p.terminalId === id)
      if (
        !pane ||
        ctx.state.activeTabId !== tab.id ||
        ctx.state.disconnected ||
        ctx.paneMemory.get(paneKey(pane))?.switchView?.disabled
      )
        return false
      const change = transferPane(
        ctx.state.tabs,
        tab,
        pane,
        drop,
        (p) => worktreeOf(ctx.state, p.hostId, p.terminalId)?.worktreeId ?? p.worktreeId,
        () => (commit ? newId('tab') : ''),
      )
      if (!change) return false
      if (commit) {
        ctx.layout?.focusChanged()
        // 다른 그룹의 탭 줄에 놓으면 새 탭이 그 그룹에 열린다.
        const group = ctx.state.groups.of[drop.id]
        ctx.set(change)
        if (group) ctx.actions().joinTab(change.activeTabId, group)
      }
      return true
    },
    moveTab: (id: string, target: string, after: boolean) => {
      const tab = ctx.state.tabs.find((item) => item.id === id)
      if (!tab || id === target) return
      const tabs = ctx.state.tabs.filter((item) => item !== tab)
      const index = tabs.findIndex((item) => item.id === target)
      if (index < 0) return
      tabs.splice(index + Number(after), 0, tab.kind === 'file' && tab.preview ? ctx.permanent(tab) : tab)
      // 다른 그룹의 탭 줄에 놓으면 그 그룹으로 옮긴다.
      const group = ctx.state.groups.of[target]
      ctx.set({ tabs })
      if (group) ctx.actions().joinTab(id, group)
    },
    activate: (tabId: string) => {
      ctx.layout?.focusChanged()
      const fresh = ctx.state.tabs.some((t) => t.id === tabId && t.kind === 'scene' && t.fresh)
      ctx.set({
        activeTabId: tabId,
        ...(fresh ? { tabs: ctx.state.tabs.map((t) => (t.id === tabId ? { ...t, fresh: false } : t)) } : {}),
      })
    },
  }
}
