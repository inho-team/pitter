import { tabTarget } from '../chrome/panel-routing.js'
import { useRooms } from '../chrome/rooms.js'
import { LiveActivity } from '../chrome/LiveActivity.js'
import type { Thread } from '../chrome/pending-requests.js'
import { ThreadScreen } from './TicketThread.js'
import { startAgentSource } from '../terminal/start-agents.js'
import { Recovery } from '../errors/recovery.js'
import { preferred } from '../device/opening.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import type { WhoAmI } from '@pitter/protocol'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { worktreeTitle } from '../App.js'
import { screenHosts, usePitter, type PitterStore, type PaneTab, type WorktreeRef } from '../api/store.js'
import { Notices } from '../chrome/Notices.js'
import { useI18n, type Lang } from '../i18n/index.js'
import { AdminScreen, type AdminKind } from './AdminScreen.js'
import { DeviceSheet } from './DeviceSheet.js'
import { NewTabSheet } from './NewTabSheet.js'
import { useGit } from '../git/useGit.js'
import { ChangesScreen } from './ChangesScreen.js'
import { PanelScreen } from './PanelScreen.js'
import { SessionScreen } from './SessionScreen.js'
import { SpacesScreen } from './SpacesScreen.js'
import { TeamsScreen } from './TeamsScreen.js'
import { TicketsScreen } from './TicketsScreen.js'
import { appHeight, useKeyboardInset } from '../theme/keyboard-inset.js'
import { useOpenSpace } from '../pwa/open-space.js'
import { browserPushEnv } from '../pwa/push.js'
import { NewWorktreeDialog, type RepoAt } from '../worktree/NewWorktreeDialog.js'
import { RemoveWorktreeDialog, type WorktreeAt } from '../worktree/RemoveWorktreeDialog.js'
import { UI_FONT } from '../theme/fonts.js'
import { useSessionTabs } from './session-tabs.js'
import { lazyPanel } from '../lazy-panel.js'

const SettingsScreen = lazyPanel(() => import('./SettingsScreen.js').then((m) => m.SettingsScreen))

export type MobileAppProps = {
  store: PitterStore
  who: WhoAmI | undefined
  lang: Lang
  onLang(lang: Lang): void
  renderTab(tab: PaneTab, active: boolean): ReactNode
}

/** 폰 화면(5절, 390×844 기준). Spaces 탭 화면과 세션 화면을 오간다. */
export function MobileApp({ store, who, lang, onLang, renderTab }: MobileAppProps) {
  const navigation = useMobileNavigation(store, who)
  const {
    notices,
    hosts,
    agents,
    available,
    setScreen,
    sheetFor,
    setSheetFor,
    preferences,
    emulators,
    emulator,
    deviceFor,
    setDeviceFor,
    simulator,
    newIn,
    setNewIn,
    removing,
    setRemoving,
    settings,
    setSettings,
    push,
    inset,
    done,
  } = navigation
  return (
    <div
      className="kr"
      data-layout="mobile"
      style={{
        height: appHeight(inset),
        boxSizing: 'border-box',
        // 홈 화면 앱(단독 창)에서 상태 표시줄·홈 표시줄에 가리지 않게 한다. 브라우저·e2e에서는 0이다.
        paddingTop: 'env(safe-area-inset-top)',
        // 자판이 열리면 홈 표시줄은 자판 뒤에 있다.
        paddingBottom: inset ? 0 : 'env(safe-area-inset-bottom)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: UI_FONT,
        color: 'var(--text)',
        background: 'var(--bg)',
        fontSize: 'calc(var(--app-size, 13px) + 1px)',
      }}
    >
      {/* 하단 탭·시트·설정(absolute)은 이 안쪽 칸을 기준으로 놓여 안전 영역 밖으로 나가지 않는다. */}
      <LiveActivity store={store} channels={navigation.rooms.data} onOpen={() => setScreen('session')} />
      <div className="phone-screen" style={screenLayout}>
        {mobileScreen(navigation, store, who, renderTab)}
        {sheetFor && (
          <NewTabSheet
            {...startAgentSource({ hosts, agents, agentsAvailable: available }, sheetFor.hostId)}
            onAgentSettings={() => {
              setSheetFor(undefined)
              setSettings('agentMenu')
            }}
            onClose={() => setSheetFor(undefined)}
            onTerminal={() => {
              if (!navigation.canLaunch(sheetFor)) return
              void store.openTerminal(sheetFor, worktreeTitle(store, sheetFor)).then(done, store.notify)
            }}
            onStartAgent={(agent) => {
              if (!navigation.canLaunch(sheetFor)) return
              setSheetFor(undefined)
              void store.launchAgent(sheetFor, agent, preferences).then(done, store.notify)
            }}
            screens={screenHosts(hosts)}
            onScreen={(hostId) => {
              store.openScreen(hostId)
              done()
            }}
            {...(emulator.enabled !== false ? { onSimulator: () => simulator(false) } : {})}
            chooseSimulator={preferred(emulator) ? () => simulator(true) : undefined}
          />
        )}
        {newIn && (
          <NewWorktreeDialog
            store={store}
            at={newIn}
            phone
            onClose={() => setNewIn(undefined)}
            onCreated={(ref) => {
              setNewIn(undefined)
              store.selectWorktree(ref)
              setSheetFor(ref)
            }}
          />
        )}
        {removing && <RemoveWorktreeDialog store={store} at={removing} phone onClose={() => setRemoving(undefined)} />}
        {deviceFor && emulators[deviceFor.hostId]?.enabled !== false && (
          <DeviceSheet
            store={store}
            manual={deviceFor.manual}
            hostId={deviceFor.hostId}
            onClose={() => setDeviceFor(undefined)}
            onOpened={() => setScreen('session')}
          />
        )}
        {(settings === 'main' || settings === 'agentMenu') && (
          <SettingsScreen
            store={store}
            focusAgentMenu={settings === 'agentMenu'}
            hosts={hosts}
            lang={lang}
            onLang={onLang}
            onBack={() => setSettings(undefined)}
            {...(push ? { push } : {})}
            onError={store.notify}
            onAdmin={setSettings}
          />
        )}
        {(settings === 'hosts' || settings === 'remote') && (
          <AdminScreen
            store={store}
            hosts={hosts}
            kind={settings}
            local={who?.kind !== 'device'}
            onBack={() => setSettings('main')}
          />
        )}
        {/* 하단 탭(16+66)·단축키 줄을 가리지 않게 그 위에 띄운다. */}
        <Notices notices={notices} onDismiss={store.dismissNotice} bottom={96} />
      </div>
    </div>
  )
}

const screenLayout = {
  position: 'relative',
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
} as const

function useMobileNavigation(store: PitterStore, who: MobileAppProps['who']) {
  const { t } = useI18n()
  const tabs = useSessionTabs(store)
  const notices = usePitter(store, (s) => s.notices)
  const hosts = usePitter(store, (s) => s.hosts)
  const available = usePitter(store, (s) => s.agentsAvailable)
  const agents = usePitter(store, (s) => s.agents)
  const [screen, setScreen] = useState<'teams' | 'tickets' | 'spaces' | 'session' | 'changes' | 'files' | 'git'>(
    'teams',
  )
  /** 세션·변경 화면에서 뒤로 가면 돌아갈 탭 화면. */
  const [home, setHome] = useState<'teams' | 'tickets' | 'spaces'>('teams')
  const goHome = () => setScreen(home)
  const goTab = (tab: 'teams' | 'tickets' | 'spaces') => {
    setHome(tab)
    setScreen(tab)
  }
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const git = useGit(store.client, screen === 'spaces' ? selected : undefined, { onError: store.notify })
  const [sheetFor, setSheetFor] = useState<WorktreeRef | undefined>()
  const canLaunch = (at: WorktreeRef) => {
    if (store.hasWorktree(at) && store.get().hosts.some((h) => h.id === at.hostId && h.state === 'connected'))
      return true
    setSheetFor(undefined)
    goTab('spaces')
    store.notify(new Error(t('menu.noWorktree')))
    return false
  }
  const preferences = usePitterSettings().settings
  const emulators = preferences.emulatorByHost
  const emulator = sheetFor ? (emulators[sheetFor.hostId] ?? {}) : {}
  const [deviceFor, setDeviceFor] = useState<{ hostId: string; manual: boolean }>()
  function simulator(manual: boolean) {
    if (!sheetFor) return
    setDeviceFor({ hostId: sheetFor.hostId, manual })
    setSheetFor(undefined)
  }

  const [newIn, setNewIn] = useState<RepoAt>()
  const [removing, setRemoving] = useState<WorktreeAt>()
  const [settings, setSettings] = useState<'main' | 'agentMenu' | AdminKind | undefined>()
  // 폰 알림은 기기(폰 쿠키)로 열었을 때만. 맥 창에는 푸시 경로가 없다.
  const push = useMemo(() => {
    // The dev server and mock pages never register a push service worker.
    if (who?.kind !== 'device' || import.meta.env.DEV || new URLSearchParams(location.search).get('mock') === '1')
      return undefined
    return { env: browserPushEnv(), api: store.client.push }
  }, [who?.kind, store])

  const inset = useKeyboardInset()

  useEffect(() => store.start(), [store])
  const rooms = useRooms(store)
  const [thread, visit] = useState<Thread>()
  const showOnly = (screen: 'teams' | 'session') => {
    visit(undefined)
    setSettings(undefined)
    setSheetFor(undefined)
    setDeviceFor(undefined)
    setNewIn(undefined)
    setRemoving(undefined)
    setScreen(screen)
  }
  // The team screen shows the usage on a phone.
  useOpenSpace(store, showOnly, { ...rooms, visit }, () => showOnly('teams'))

  const inSession = screen === 'session' && tabs.length > 0
  const openSheet = () => {
    const state = store.get()
    const ref = state.activeTabId && tabTarget(state, state.activeTabId)
    if (!ref || !store.hasWorktree(ref)) return goTab('spaces')
    setSheetFor(ref)
  }
  const done = () => {
    setSheetFor(undefined)
    setScreen('session')
  }

  return {
    rooms,
    thread,
    visit,
    notices,
    hosts,
    agents,
    available,
    screen,
    setScreen,
    home,
    goHome,
    goTab,
    git,
    sheetFor,
    setSheetFor,
    preferences,
    emulators,
    emulator,
    deviceFor,
    setDeviceFor,
    simulator,
    newIn,
    setNewIn,
    removing,
    setRemoving,
    settings,
    setSettings,
    push,
    inset,
    inSession,
    openSheet,
    canLaunch,
    done,
  }
}

function mobileScreen(
  navigation: ReturnType<typeof useMobileNavigation>,
  store: PitterStore,
  who: MobileAppProps['who'],
  renderTab: MobileAppProps['renderTab'],
) {
  const {
    screen,
    setScreen,
    home,
    goHome,
    goTab,
    git,
    setSheetFor,
    setNewIn,
    setRemoving,
    setSettings,
    inSession,
    openSheet,
  } = navigation
  if (navigation.thread)
    return (
      <ThreadScreen
        key={navigation.thread.threadId}
        store={store}
        thread={navigation.thread}
        shared={navigation.rooms}
        back={() => {
          navigation.visit(undefined)
          goHome()
        }}
        onOpen={() => {
          navigation.visit(undefined)
          setScreen('session')
        }}
      />
    )
  return (
    <Recovery area="screen" key={screen}>
      {inSession ? (
        <SessionScreen store={store} onBack={goHome} onNewTab={openSheet} renderTab={renderTab} />
      ) : screen === 'changes' ? (
        <ChangesScreen
          store={store}
          readOnly={who?.kind === 'device'}
          onBack={goHome}
          onOpened={() => setScreen('session')}
          onAll={() => setScreen('git')}
        />
      ) : screen === 'files' || screen === 'git' ? (
        <PanelScreen
          store={store}
          kind={screen}
          readOnly={who?.kind === 'device'}
          onBack={screen === 'git' ? () => setScreen('changes') : goHome}
          onOpened={() => setScreen('session')}
        />
      ) : screen === 'tickets' || (screen === 'session' && home === 'tickets') ? (
        <TicketsScreen
          store={store}
          onOpen={() => setScreen('session')}
          onSettings={() => setSettings('main')}
          onTab={goTab}
        />
      ) : screen === 'teams' || (screen === 'session' && home === 'teams') ? (
        <TeamsScreen
          store={store}
          onOpen={() => setScreen('session')}
          onSettings={() => setSettings('main')}
          onTab={goTab}
        />
      ) : (
        <SpacesScreen
          inbox={{ data: navigation.rooms.data, visit: navigation.visit, process: () => setScreen('teams') }}
          store={store}
          onOpen={() => setScreen('session')}
          onNewTab={setSheetFor}
          onNewWorktree={setNewIn}
          onRemoveWorktree={setRemoving}
          onSettings={() => setSettings('main')}
          gitChanges={git.status?.changes.length ?? 0}
          onGit={() => setScreen('changes')}
          onFiles={() => setScreen('files')}
          onTab={goTab}
        />
      )}
    </Recovery>
  )
}
