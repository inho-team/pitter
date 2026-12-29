import { BrowserSpaces } from '../../browser/SpaceList.js'
import { useState } from 'react'
import { RowMenus } from '../RowMenu.js'
import { SessionMenu, muteItems } from '../Attention.js'
import { Channels } from '../Channels.js'
import { ASSISTANT_ID } from '@pitter/protocol'
import { type WorktreeRef } from '../../api/store.js'
import { DefaultBotRow } from '../../agent/Assistant.js'
import { NotificationsPanel } from '../NotificationsPanel.js'
import { AgentsPanel } from '../AgentsPanel.js'
import { PersonPlusIcon } from '../../theme/icons.js'
import { NoHosts } from '../EmptyState.js'
import { ConnectionsPanel } from '../../connections/ConnectionsPanel.js'
import { BrandRow } from '../Header.js'
import { worktreeOf } from '../../api/store.js'
import { SidePanel } from '../SidePanel.js'
import { SpacesTree } from '../SpacesTree.js'
import { setProjectHidden, type Project } from '../../settings/hidden-projects.js'
import { type MenuItem } from '../tab-menu.js'
import { worktreeTitle } from './shared.js'
import { type AppModel } from './model.js'

function channelProjects({ advanced, spaces, hosts }: AppModel) {
  if (advanced) return spaces
  if (!window.pitter?.openLocalProject) return []
  return spaces.filter((s) => hosts.some((h) => h.isLocal && h.id === s.hostId))
}

function useNavigation(model: AppModel) {
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem('pitter.sharedWorktreesOpen') === 'true'
    } catch {
      return false
    }
  })
  const toggleTree = () => {
    setExpanded(!expanded)
    try {
      localStorage.setItem('pitter.sharedWorktreesOpen', String(!expanded))
    } catch {
      /* Keep the choice in memory if storage is unavailable. */
    }
  }
  return {
    expanded: model.advanced && expanded,
    advanced: model.advanced,
    toggleTree,
    tickets: () => {
      model.setRightTab('tickets')
      model.showPanel('right')
    },
    work: () => model.openView('work'),
    activity: () => model.setLeftTab('notifications'),
  }
}

export function LeftStage({ model }: { model: AppModel }) {
  const navigation = useNavigation(model)
  const {
    store,
    version,
    t,
    hosts,
    trees,
    selected,
    agents,
    treeMemory,
    leftTab,
    toolWaiting,
    setOverview,
    filter,
    usage,
    active,
    setAdding,
    setNewIn,
    setRemoving,
    setCtx,
    layout,
    panels,
    docked,
    grip,
    drawer,
    hidePanel,
    selectTarget,
    opening,
    chooseChannel,
    workAgents,
    browserSpaces,
    teams,
    bots,
    setTeamAt,
    openMember,
    chats,
    feed,
    activeRoom,
    openRoom,
    setEditing,
    roomMenu,
    roomProps,
    connectLocal,
  } = model
  return (
    <RowMenus.Provider value={setCtx}>
      {(docked('left') || drawer === 'left') && (
        <SidePanel
          side="left"
          mode={layout.left}
          open={drawer === 'left'}
          width={panels.widths.left}
          label={t('panel.left')}
          onClose={() => hidePanel('left')}
        >
          <BrandRow
            showName={usage.settings.showTitlebarAppName}
            version={window.pitter?.appVersion && version}
            label={t('panel.closeLeft')}
            onClose={() => hidePanel('left')}
          />
          {leftTab === 'spaces' ? (
            <Channels
              spaces={channelProjects(model)}
              chats={chats}
              agents={workAgents}
              members={bots}
              toolWaiting={toolWaiting}
              query={filter}
              selected={selected}
              active={!feed && active?.kind === 'agent' ? JSON.stringify([active.hostId, active.sessionId]) : undefined}
              add={() => setEditing('new')}
              onSelect={chooseChannel}
              rooms={roomProps.rooms}
              talking={!!activeRoom}
              openRoom={openRoom}
              roomMenu={roomMenu}
              addHost={() => setAdding(true)}
              browserSpaces={<BrowserSpaces spaces={browserSpaces} onOpen={opening(store.openSpace)} />}
              {...navigation}
            >
              <SessionMenu.Provider
                value={(s, x, y, keyboard) =>
                  setCtx({ items: muteItems(store, t, s.hostId, 'session', s.sessionId), x, y, keyboard })
                }
              >
                <SpacesTree
                  memory={treeMemory}
                  empty={<NoHosts onConnectLocal={() => void connectLocal()} onAdd={() => setAdding(true)} />}
                  hosts={hosts}
                  trees={trees}
                  agents={workAgents}
                  spaces={browserSpaces}
                  onSpace={opening(store.openSpace)}
                  onOpenAgent={opening((host: string, id: string) => {
                    const a = agents[host]?.find((a) => a.sessionId === id)
                    if (a) selectTarget({ hostId: host, worktreeId: a.worktreeId })
                    store.attachAgent(host, id)
                  })}
                  selected={selected}
                  onSelectWorktree={chooseChannel}
                  onNewWorktree={setNewIn}
                  onProjectMenu={projectMenu(model)}
                  onWorktreeMenu={(at, x, y, keyboard) => {
                    const wt = trees[at.hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === at.worktreeId)
                    if (!wt) return
                    const items: MenuItem[] = [
                      {
                        label: t(wt.pinned ? 'settings.unpinWorkspace' : 'settings.pinWorkspace'),
                        run: () => {
                          void store.client.worktrees.pin(at.hostId, at.worktreeId, !wt.pinned).catch(store.notify)
                        },
                      },
                    ]
                    items.push(...muteItems(store, t, at.hostId, 'worktree', at.worktreeId))
                    if (!wt.isMain) items.push({ label: t('wt.remove'), danger: true, run: () => setRemoving(at) })
                    setCtx({ items, x, y, keyboard: !!keyboard })
                  }}
                  onOpenTerminal={opening((hostId: string, terminalId: string, title: string) => {
                    selectTarget(worktreeOf(store.get(), hostId, terminalId))
                    store.attachTerminal(hostId, terminalId, title)
                  })}
                  onNewTerminal={opening((ref: WorktreeRef) => {
                    model.chooseLaunchSpace(ref)
                    void store.openTerminal(ref, worktreeTitle(store, ref))
                  })}
                />
              </SessionMenu.Provider>
            </Channels>
          ) : leftTab === 'notifications' ? (
            <NotificationsPanel model={model} />
          ) : leftTab === 'connections' ? (
            <ConnectionsPanel
              store={store}
              onOpened={opening(() => setOverview(false))}
              onMenu={(items, x, y, keyboard) => setCtx({ items, x, y, keyboard })}
            />
          ) : (
            <>
              <div className="workspace-heading">
                <h2>
                  {t('left.agents')} <span>{bots.length + 1}</span>
                </h2>
                <span style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <button
                    aria-label={t('left.newTeam')}
                    title={t('left.newTeam')}
                    onClick={() => setTeamAt('new')}
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 6,
                      color: 'var(--muted)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <PersonPlusIcon size={15} />
                  </button>
                  <button
                    aria-label={t('left.addMember')}
                    title={t('left.addMember')}
                    onClick={() => setEditing('new')}
                    style={{ width: 24, height: 24, borderRadius: 6, color: 'var(--muted)', fontSize: 16 }}
                  >
                    +
                  </button>
                </span>
              </div>
              <AgentsPanel
                defaultBot={<DefaultBotRow store={store} onEdit={() => setEditing(ASSISTANT_ID)} />}
                agents={workAgents}
                teams={teams}
                members={bots}
                spaces={browserSpaces}
                onSpace={opening(store.openSpace)}
                onMember={opening(openMember)}
                onEditMember={setEditing}
                onChat={(id) => (roomProps.rooms.loaded ? openRoom('dm:' + id) : opening(openMember)(id))}
                onDeleteMember={(id) => setEditing(id, true)}
                onDeleteTeam={(id) => setTeamAt(id, true)}
                onEditTeam={setTeamAt}
                onTeamWorkflow={(id) => void store.openWorkflow('team', id).catch(() => {})}
                onMemberWorkflow={(id) => void store.openWorkflow('member', id).catch(() => {})}
                onNewTeam={() => setTeamAt('new')}
                onNewMember={() => setEditing('new')}
              />
            </>
          )}
        </SidePanel>
      )}
      {grip('left')}
    </RowMenus.Provider>
  )
}

function projectMenu({ setCtx, store, t }: AppModel) {
  return (project: Project, x: number, y: number, keyboard = false) => {
    const run = () => {
      if (!setProjectHidden(project, true)) store.notify(t('space.saveFailed'))
    }
    setCtx({ x, y, keyboard, items: [{ label: t('space.hideProject'), run }] })
  }
}
