import { useMemo, useState } from 'react'
import type { AgentStatus, AgentSummary, TreeTerminal } from '@pitter/protocol'
import { tabStatus, usePitter, type WorktreeRef } from '../../api/store.js'
import { workspaceKey } from '../panel-routing.js'
import { useFloatingWorkspace } from '../../settings/FloatingWorkspace.js'
import { type ActivityModel } from './useActivity.js'

export function useOverview(model: ActivityModel) {
  const {
    store,
    who,
    t,
    hosts,
    tabs,
    trees,
    activeTabId,
    selected,
    agents,
    setOverview,
    usage,
    openSettings,
    setMenuOpen,
    spaces,
    workAgents,
  } = model
  const floating = useFloatingWorkspace(
    store,
    spaces.filter((s) => hosts.some((h) => h.id === s.hostId && h.state === 'connected')),
    tabs,
    activeTabId,
    model.launchSpace,
    () => openSettings('floating'),
  )
  const overlay = who?.kind !== 'device' ? floating.shown : undefined
  const keepFile = usage.settings.editorPreviewTabsEnabled ? store.keepFile : undefined
  const spaceLabel = (at: WorktreeRef) => spaces.find((s) => workspaceKey(s) === workspaceKey(at))?.label ?? ''
  const openMember = (id: string) => {
    if (store.openMember(id) === 'no-worktree') store.notify(new Error(t('menu.noWorktree')))
  }
  const chats = useMemo(() => {
    const rank = (s: AgentSummary) => (s.status === 'attention' ? 0 : s.status === 'working' ? 1 : 2)
    return Object.values(workAgents)
      .flat()
      .filter((s) => !s.hidden)
      .sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
  }, [workAgents])
  const agentStatus = useMemo(() => {
    const out: Record<string, AgentStatus> = {}
    for (const tab of tabs) {
      const status = tabStatus(tab, agents)
      if (status) out[tab.id] = status
    }
    return out
  }, [tabs, agents])
  const terminalDetails = useMemo(() => {
    const details: Record<string, TreeTerminal> = {}
    for (const tab of tabs) {
      const pane = tab.kind === 'terminal' ? tab.panes[0] : undefined
      if (!pane) continue
      const terminal = trees[pane.hostId]
        ?.flatMap((repo) => repo.worktrees)
        .flatMap((worktree) => worktree.terminals)
        .find((terminal) => terminal.id === pane.terminalId)
      if (terminal) details[tab.id] = terminal
    }
    return details
  }, [tabs, trees])
  const startAgent = (agent: string) => {
    setMenuOpen(false)
    const ref = model.launchTarget()
    if (!ref) return store.notify(new Error(t('menu.noWorktree')))
    void store.launchAgent(ref, agent, usage.settings).catch(store.notify)
  }
  const channel = spaces.find((s) => workspaceKey(s) === workspaceKey(selected))
  // 탭을 열거나 고르면(이미 고른 탭이어도) 덮고 있던 화면을 걷는다.
  const shows = usePitter(store, (s) => s.shows)
  const [seen, setSeen] = useState(shows)
  if (seen !== shows) {
    setSeen(shows)
    setOverview(false)
  }

  return {
    ...model,
    floating,
    overlay,
    keepFile,
    spaceLabel,
    openMember,
    chats,
    agentStatus,
    terminalDetails,
    startAgent,
    channel,
    shows,
  }
}
export type OverviewModel = ReturnType<typeof useOverview>
