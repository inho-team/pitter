import { useRailTools, useRailMigration, railTools, type RailTool } from '../rail-tools.js'
import { useAdvancedMode } from '../../settings/WorkspaceMode.js'
import { panelTarget, panelWorkspace } from '../panel-routing.js'
import { useRooms } from '../rooms.js'
import { usePendingTools } from '../BotTools.js'
import { useMemo, useState } from 'react'
import { usePitter } from '../../api/store.js'
import { type LeftPanel } from '../AppRail.js'
import { usePanelState } from '../usePanelState.js'
import { TreeMemory } from '../SpacesTree.js'
import { useI18n, type Lang } from '../../i18n/index.js'
import { type AppProps } from './shared.js'

export function useWorkspace(model: AppProps & { lang: Lang }) {
  const { store } = model
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const tabs = usePitter(store, (s) => s.tabs)
  const activeTabId = usePitter(store, (s) => s.activeTabId)
  const groups = usePitter(store, (s) => s.groups)
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const notices = usePitter(store, (s) => s.notices)
  const agents = usePitter(store, (s) => s.agents)
  const agentsAvailable = usePitter(store, (s) => s.agentsAvailable)
  const [treeMemory] = useState(() => new TreeMemory())
  const saved = usePitter(store, (s) => s.ssh.connections)
  const temporary = usePitter(store, (s) => s.ssh.temporary)
  const servers = useMemo(() => (temporary ? saved.concat(temporary) : saved), [saved, temporary])
  useRailMigration(store)
  const { enabled, toggle } = useRailTools()
  const toggleRailTool = (tool: RailTool, on: boolean) => {
    try {
      toggle(tool, on)
    } catch {
      store.notify(t('space.saveFailed'))
    }
  }
  const [leftTab, setLeftTab] = useState<LeftPanel>('spaces')
  if (railTools.some((tool) => tool === leftTab && !enabled.includes(tool))) setLeftTab('spaces')
  const toolWaiting = usePendingTools(store.client.botTools)
  const rooms = useRooms(store)
  const roomOwners = useMemo(
    () => new Map(rooms.data.sessions.map((s) => [JSON.stringify([s.hostId, s.sessionId]), s.memberId])),
    [rooms.data.sessions],
  )
  /** What to show instead of tabs: the first screen when there are no channels, or a worktree's threads. */
  const [view, setView] = useState<'room' | 'threads'>(() => (store.restoring() ? 'threads' : 'room'))
  /** 탭 대신 위의 화면을 보인다. 보던 탭이 있으면(폰 폭에 다녀온 때 등) 그 탭부터 보인다. */
  const [overview, setOverview] = useState(() => !store.get().activeTabId)
  const [filter, setFilter] = useState('')
  const advanced = useAdvancedMode()
  const welcome = overview && view === 'room' && rooms.loaded && !rooms.data.rooms.length
  const at = welcome ? selected : panelTarget(store.get(), overview, view)
  const { panelRef, targetName, supportsGit, rootPath } = panelWorkspace(trees, advanced ? at : undefined)
  /** The channel whose settings are open. They use the right panel, in basic mode too. */
  const [roomSettings, setRoomSettings] = useState<{ id: string; locations: boolean }>()
  const channelSettings = roomSettings && rooms.data.rooms.find((room) => room.id === roomSettings.id)
  const hasRight = !!panelRef || !!channelSettings
  const { rightTab: requested, pick: setRightTab, collapsed, fold } = usePanelState(store.client, panelRef, hasRight)
  const rightTab = !supportsGit && (requested === 'git' || requested === 'checks') ? 'files' : requested
  const disconnected = usePitter(store, (s) => s.disconnected)
  const offline = selected && (disconnected || hosts.find((h) => h.id === selected.hostId)?.state !== 'connected')

  return {
    ...model,
    t,
    hosts,
    trees,
    tabs,
    activeTabId,
    groups,
    selected,
    panelRef,
    advanced,
    roomSettings,
    setRoomSettings,
    channelSettings,
    hasRight,
    notices,
    agents,
    agentsAvailable,
    treeMemory,
    servers,
    enabledRailTools: enabled,
    toggleRailTool,
    leftTab,
    setLeftTab,
    setRightTab,
    collapsed,
    fold,
    toolWaiting,
    rooms,
    roomOwners,
    view,
    setView,
    overview,
    setOverview,
    filter,
    setFilter,
    targetName,
    rootPath,
    supportsGit,
    rightTab,
    offline,
  }
}
export type WorkspaceModel = ReturnType<typeof useWorkspace>
