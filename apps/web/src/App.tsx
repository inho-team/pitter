import { usePitterSettings, usePitterUsage } from './settings/SettingsProvider.js'
import type { ReactNode } from 'react'
import { WorkspaceMode } from './settings/WorkspaceMode.js'
import { isDaemonTerminal } from './api/terminal-id.js'
import { appHeight } from './theme/keyboard-inset.js'
import { ChannelTop } from './chrome/app/ChannelHead.js'
import { AppRail } from './chrome/AppRail.js'
import { MachineTools } from './chrome/MachineTools.js'
import { TidyTool } from './worktree/TidyTool.js'
import { UpdateBanner } from './chrome/UpdateBanner.js'
import { StatusBar } from './chrome/StatusBar.js'
import { LiveActivity } from './chrome/LiveActivity.js'
import { primaryUsage } from './settings/appearance.js'
import { UI_FONT } from './theme/fonts.js'
import { type AppProps } from './chrome/app/shared.js'
import { RequestChannels } from './workflow/request-runs.js'
import { type AppModel, useAppModel } from './chrome/app/model.js'
import { LeftStage } from './chrome/app/LeftStage.js'
import { CenterStage } from './chrome/app/CenterStage.js'
import { RightStage } from './chrome/app/RightStage.js'
import { AppDialogs, closeAppDialogs } from './chrome/app/AppDialogs.js'
import { SettingsDialogs, closeSettingsDialogs } from './chrome/app/SettingsDialogs.js'
import { MoveDialog } from './chrome/app/MoveDialog.js'
import { FileDialogs, closeFileDialogs } from './chrome/app/FileDialogs.js'
import { Recovery } from './errors/recovery.js'

import './chrome/panels.css'
export { worktreeTitle, type AppProps } from './chrome/app/shared.js'
/** 데스크톱 골격(4.0.1절): 레일 48 · 왼쪽 280 · 가운데 · 오른쪽 360(양옆은 끌어서 조절) · 상태 표시줄 34. 헤더 줄 없이 모든 영역이 창 맨 위에서 시작한다. */
export function DesktopApp(props: AppProps) {
  return (
    <WorkspaceMode>
      <App {...props} />
    </WorkspaceMode>
  )
}
export function App(props: AppProps) {
  const model = useAppModel(props)
  return (
    <RequestChannels.Provider value={model.rooms.data}>
      <TidyTool store={model.store} hosts={model.hosts} channels={model.rooms.data}>
        {(tool, notice) => <Layout model={model} tool={tool} notice={notice} />}
      </TidyTool>
    </RequestChannels.Provider>
  )
}
function Layout({ model, tool, notice }: { model: AppModel; tool: ReactNode; notice: ReactNode }) {
  const {
    store,
    who,
    hosts,
    trees,
    leftTab,
    setLeftTab,
    usage,
    setRemoteOpen,
    openSettings,
    setMoving,
    inset,
    docked,
    drawer,
    showPanel,
    openTerminals,
    floating,
    remoteConnected,
  } = model
  return (
    <div
      className="kr ch-mode"
      data-rail-auto={usage.settings.appRailAutoHide || undefined}
      style={{
        position: 'relative',
        height: appHeight(inset),
        boxSizing: 'border-box',
        // 홈 화면에 설치한 태블릿에서 상태 표시줄·홈 표시줄에 가리지 않게 한다. 맥 창에서는 0이다.
        paddingTop: 'env(safe-area-inset-top)',
        paddingRight: 'env(safe-area-inset-right)',
        paddingBottom: inset ? 0 : 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: UI_FONT,
        color: 'var(--text)',
        background: 'var(--bg)',
        fontSize: 'var(--app-size, 13px)',
      }}
    >
      <Recovery area="chrome">
        <ChannelTop model={model} />
      </Recovery>
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <Recovery area="chrome">
          <AppRail
            tools={model.enabledRailTools}
            autoHide={usage.settings.appRailAutoHide}
            panel={docked('left') || drawer === 'left' ? leftTab : undefined}
            onPanel={(panel) => {
              setLeftTab(panel)
              showPanel('left')
            }}
            onSettings={() => openSettings()}
            onView={model.openView}
            onTool={model.toggleRailTool}
            onMove={() => setMoving(true)}
          />
        </Recovery>
        {/* 서랍은 레일을 덮지 않는다. */}
        <div style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex' }}>
          <Recovery area="chrome">
            <LeftStage model={model} />
          </Recovery>
          <Recovery area="chrome">
            <CenterStage model={model} />
          </Recovery>
          <Recovery area="chrome">
            <RightStage model={model} />
          </Recovery>
        </div>
      </div>
      {who?.kind !== 'device' && floating.corner}
      <LiveActivity store={store} channels={model.rooms.data} />
      <Recovery area="chrome">
        <UpdateBanner
          terminals={openTerminals}
          daemonOnly={
            openTerminals > 0 &&
            model.tabs.every(
              (tab) => tab.kind !== 'terminal' || tab.panes.every((pane) => isDaemonTerminal(pane.terminalId)),
            )
          }
          sessions={model.allSessions}
          unsaved={model.unsavedTabs.length}
          notify={store.notify}
        />
      </Recovery>
      <Recovery area="chrome">{notice}</Recovery>
      <Recovery area="chrome">
        <AppStatusBar
          hosts={hosts}
          floating={who?.kind !== 'device' && floating.status}
          tools={
            <>
              <Recovery area="chrome">
                <MachineTools
                  client={store.client}
                  hosts={hosts}
                  checkUpdates={usage.loaded && usage.settings.checkAgentCliUpdates}
                  notify={store.notify}
                  onOpenUrl={(url, host) => void store.openBrowser(url, undefined, host).catch(store.notify)}
                  tasks={(hostId, worktreeId) => {
                    const at = { hostId, worktreeId }
                    const sessions = (model.workAgents[hostId] ?? []).filter(
                      (s) => s.hostId === hostId && s.worktreeId === worktreeId,
                    )
                    const terminals =
                      trees[hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === worktreeId)?.terminals ?? []
                    return [
                      ...sessions
                        .filter((s) => !s.hidden && !s.done)
                        .map((s) => ({
                          kind: 'chat' as const,
                          id: s.sessionId,
                          title: s.title,
                          open: () => model.roomProps.openSession({ ...at, sessionId: s.sessionId }),
                        })),
                      ...terminals
                        .filter((t) => !t.ended && !sessions.some((s) => s.terminalId === t.id))
                        .map((t) => ({
                          kind: 'terminal' as const,
                          id: t.id,
                          title: t.paneTitle || t.title,
                          open: model.opening(() => {
                            model.setOverview(false)
                            model.selectTarget(at)
                            store.attachTerminal(hostId, t.id, t.title, worktreeId)
                          }),
                        })),
                    ]
                  }}
                  nameOf={(hostId, worktreeId) => {
                    const owner = trees[hostId]?.find((r) => r.worktrees.some((w) => w.id === worktreeId))
                    const at = owner?.worktrees.find((w) => w.id === worktreeId)
                    return owner && at && `${owner.name} / ${at.displayName}`
                  }}
                />
              </Recovery>
              <Recovery area="chrome">{tool}</Recovery>
            </>
          }
          remoteConnected={remoteConnected}
          onUsage={() => openSettings('ai')}
          onDaemons={() => openSettings('daemons')}
          onPhone={() => setRemoteOpen(true)}
        />
      </Recovery>
      <Recovery area="dialog" onDismiss={() => closeAppDialogs(model)}>
        <AppDialogs model={model} />
      </Recovery>
      <Recovery area="dialog" onDismiss={() => closeSettingsDialogs(model)}>
        <SettingsDialogs model={model} />
      </Recovery>
      <Recovery area="dialog" onDismiss={model.closeMove}>
        <MoveDialog model={model} />
      </Recovery>
      <Recovery area="dialog" onDismiss={() => closeFileDialogs(model)}>
        <FileDialogs model={model} />
      </Recovery>
    </div>
  )
}

function AppStatusBar({
  hosts,
  ...props
}: { hosts: AppModel['hosts'] } & Omit<
  React.ComponentProps<typeof StatusBar>,
  'usage' | 'showUsage' | 'updatedAt' | 'refreshing' | 'onRefresh'
>) {
  const { usage, usageUpdatedAt, refreshing, refreshUsage } = usePitterUsage()
  const { settings } = usePitterSettings()
  return (
    <StatusBar
      {...props}
      usage={primaryUsage(hosts, usage)}
      showUsage={settings.showUsageInStatusBar}
      updatedAt={usageUpdatedAt}
      refreshing={refreshing}
      onRefresh={refreshUsage}
    />
  )
}
