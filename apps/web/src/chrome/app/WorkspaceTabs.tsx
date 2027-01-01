import { startAgentSource } from '../../terminal/start-agents.js'
import type { Tab } from '../../api/store.js'
import { ReviewContext } from '../../settings/plugin-suggestions.js'
import { preferred } from '../../device/opening.js'
import { roomAt } from '../rooms.js'
import { RoomView } from '../RoomView.js'
import { Sender, ThreadFeed } from '../Channels.js'
import { screenHosts } from '../../api/store.js'

import { renamable } from '../tab-menu.js'
import { TabArea } from '../TabArea.js'
import { tabsIn } from '../tab-groups.js'
import { roomOfDrag } from '../tab-drag.js'
import { tabRowMenu } from '../tab-row-menu.js'
import { ViewPane } from '../../views/ViewPane.js'
import { TabRow } from '../TabRow.js'
import { NewTabMenu } from '../../terminal/NewTabMenu.js'
import { WorkSourceContext } from '../../work/work-source-context.js'
import { workSource } from './work-source.js'
import { type AppModel } from './model.js'

export function WorkspaceTabs({ model }: { model: AppModel }) {
  const {
    launchSimulator,
    store,
    who,
    t,
    hosts,
    tabs,
    activeTabId,
    groups,
    launchSpace,
    servers,
    setOverview,
    menuOpen,
    setMenuOpen,
    renaming,
    setRenaming,
    bells,
    emulator,
    simulatorEnabled,
    closeMenu,
    showMenu,
    setCtx,
    activateTab,
    chooseChannel,
    newTerminal,
    newBrowser,
    spaces,
    openView,
    unsavedTabs,
    browserPages,
    members,
    scenesReady,
    floating,
    overlay,
    keepFile,
    chats,
    agentStatus,
    terminalDetails,
    startAgent,
    panelOpener,
    talking,
    feed,
  } = model

  return (
    <>
      <TabArea
        store={store}
        covered={feed}
        float={overlay && { ...overlay, header: floating.header }}
        strip={
          talking
            ? undefined
            : (group, edge) => {
                const row = group ? tabsIn(groups, tabs, group) : tabs
                return (
                  <TabRow
                    onKeepFile={keepFile}
                    bells={bells}
                    renaming={renaming}
                    onRenameStart={(id) =>
                      renamable(
                        store,
                        tabs.find((x) => x.id === id),
                      ) && setRenaming(id)
                    }
                    onRename={(id, title) => {
                      setRenaming(undefined)
                      const tab = tabs.find((x) => x.id === id)
                      if (title !== undefined && tab?.kind === 'terminal' && renamable(store, tab))
                        void store.renameTerminal(tab.panes[0]!, title).catch(() => store.notify(t('term.titleFailed')))
                    }}
                    onMove={(id, target, after) => {
                      const room = roomOfDrag(id)
                      if (room === undefined) return store.moveTab(id, target, after)
                      store.placeRoom(room, groups.of[target] ?? groups.focused, 'center')
                      const opened = store.get().activeTabId
                      if (opened) store.moveTab(opened, target, after)
                    }}
                    tabs={row}
                    members={members}
                    activeTabId={feed ? undefined : group ? groups.shown[group] : activeTabId}
                    onActivate={(id) => {
                      setOverview(false)
                      activateTab(id)
                    }}
                    onClose={store.requestClose}
                    onNewTab={() => setMenuOpen((o) => !o)}
                    hostNames={Object.fromEntries(hosts.map((h) => [h.id, h.name]))}
                    servers={servers}
                    agentStatus={agentStatus}
                    terminalDetails={terminalDetails}
                    unsaved={unsavedTabs}
                    site={{ api: store.client.browser, pages: browserPages }}
                    onMute={(id, on) => void store.client.browser.act(id, { do: 'mute', on }).catch(store.notify)}
                    onContextMenu={(id, x, y) =>
                      setCtx({
                        items: tabRowMenu({
                          store,
                          t,
                          id,
                          row,
                          group,
                          onRename: setRenaming,
                          onKeepFile: keepFile,
                        }),
                        x,
                        y,
                        tab: id,
                      })
                    }
                    menu={
                      menuOpen && (!group || group === groups.focused) ? (
                        <NewTabMenu
                          onTerminal={newTerminal}
                          // 시뮬레이터는 이 컴퓨터의 것만 열므로 Windows 앱에는 두지 않는다.
                          onSimulator={simulatorEnabled ? () => launchSimulator('auto') : undefined}
                          chooseSimulator={
                            simulatorEnabled && preferred(emulator) ? () => launchSimulator('manual') : undefined
                          }
                          onBrowser={window.pitter?.browser ? newBrowser : undefined}
                          screens={screenHosts(hosts)}
                          onScreen={(hostId) => {
                            setMenuOpen(false)
                            store.openScreen(hostId)
                          }}
                          onLogs={
                            who?.kind !== 'device'
                              ? () => {
                                  setMenuOpen(false)
                                  store.openLog({ kind: 'app' }, t('logs.appTab'))
                                }
                              : undefined
                          }
                          onScenes={
                            scenesReady
                              ? () => {
                                  setMenuOpen(false)
                                  store.openScene(undefined, t('scene.list'))
                                }
                              : undefined
                          }
                          onView={openView}
                          {...startAgentSource(model, launchSpace?.hostId)}
                          onAgentSettings={() => {
                            closeMenu()
                            model.openSettings('general', true)
                          }}
                          onStartAgent={startAgent}
                          spaces={spaces.filter((s) => hosts.some((h) => h.id === s.hostId && h.state === 'connected'))}
                          space={launchSpace}
                          onSpace={model.chooseLaunchSpace}
                        />
                      ) : null
                    }
                    onMenuDismiss={closeMenu}
                    start={panelOpener('left', edge.left)}
                    end={panelOpener('right', edge.right)}
                  />
                )
              }
        }
        renderPanel={renderPanel(model)}
      >
        {feed && !talking && (
          <ThreadFeed chats={chats} members={members} spaces={spaces} onSelect={chooseChannel} create={showMenu} />
        )}
      </TabArea>
    </>
  )
}

function renderPanel(model: AppModel) {
  const {
    store,
    renderTab,
    who,
    rooms,
    roomOwners,
    setPluginReview,
    openSettings,
    members,
    setTicketAt,
    openWorkChat,
    roomProps,
  } = model
  return (tab: Tab, visible: boolean, focused: boolean) => (
    <Sender.Provider
      value={
        tab.kind === 'agent'
          ? {
              agent: tab.agent,
              member: members.find(
                (m) => m.id === (tab.memberId ?? roomOwners.get(JSON.stringify([tab.hostId, tab.sessionId]))),
              ),
            }
          : null
      }
    >
      <ReviewContext.Provider
        value={
          who?.kind === 'device'
            ? undefined
            : (item) => {
                setPluginReview(item)
                openSettings('plugins')
              }
        }
      >
        {tab.kind === 'view' ? (
          <WorkSourceContext.Provider value={(at) => workSource(model, at)}>
            <ViewPane
              store={store}
              tab={tab}
              active={visible}
              owners={roomOwners}
              onTicket={setTicketAt}
              onChat={openWorkChat}
              onAutomations={who?.kind !== 'device' ? () => openSettings('automations') : undefined}
            />
          </WorkSourceContext.Provider>
        ) : tab.kind === 'room' ? (
          <div className="room-tab">
            <RoomView
              key={tab.roomId}
              {...roomProps}
              visible={visible}
              rooms={roomAt(rooms, tab.roomId, tab.thread, (thread) => store.showThread(tab.id, thread))}
            />
          </div>
        ) : (
          renderTab?.(tab, visible, focused)
        )}
      </ReviewContext.Provider>
    </Sender.Provider>
  )
}
