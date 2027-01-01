import { demoFrame, demoShell } from './demo/session.js'
import { ReportSource } from './errors/BugReport.js'
import { ApprovalInbox } from './agent/ApprovalInbox.js'
import { Recovery, log, rootOptions } from './errors/recovery.js'
import './bridge.js'
import { MaintenanceCards } from './agent/MaintenanceCards.js'
import { CheckAlerts } from './git/CheckAlerts.js'
import { SKIN_COLORS, storedSkin, alertTarget, alertText, type WhoAmI } from '@pitter/protocol'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DesktopApp } from './App.js'
import { UnlockSheet } from './admin/UnlockSheet.js'
import {
  claimDevice,
  createHttpClient,
  deviceWhoami,
  ServerUnreachable,
  sessionToken,
  type PitterClient,
} from './api/client.js'
import { useBoot, type Boot } from './api/use-boot.js'
import { LinkProvider } from './browser/LinkProvider.js'
import { reloadActive } from './browser/reload.js'
import { createPitterStore, shownPane, usePitter, type PitterStore, type PaneTab } from './api/store.js'
import { I18nProvider, loadLanguage, pickDefaultLanguage, useI18n, type Lang } from './i18n/index.js'
import { ConnectionWorkspace } from './connections/ConnectionWorkspace.js'
import { EndTerminalGuard } from './terminal/EndTerminalGuard.js'
import { UnsavedGuard } from './git/UnsavedGuard.js'
import { MobileApp } from './mobile/MobileApp.js'
import { ConnectionsRoot } from './connections/ConnectionAsks.js'
import { MobileView } from './mobile/MobileView.js'
import { SettingsProvider } from './settings/SettingsProvider.js'
import { OfflineScreen } from './mobile/OfflineScreen.js'
import { PairScreen } from './mobile/PairScreen.js'
import { ReloadNotice } from './pwa/ReloadNotice.js'
import { registerServiceWorker, shouldRegister } from './pwa/register.js'
import { isIOS, isStandalone } from './pwa/standalone.js'
import { shouldPhoneFit, shouldShowKeys, useCoarsePointer, useMobileLayout } from './mobile/layout.js'
import { SplitView } from './terminal/SplitView.js'
import './theme/tokens.css'
import './theme/controls.css'
import './theme/form.css'
import { lazyPanel } from './lazy-panel.js'

const Standalone = lazyPanel(() => import('./studio/Standalone.js').then((m) => m.Standalone))
const TerminalPane = lazyPanel(() => import('./terminal/TerminalPane.js').then((m) => m.TerminalPane))
const BrowserPane = lazyPanel(() => import('./browser/BrowserPane.js').then((m) => m.BrowserPane))
const MobileSpacePane = lazyPanel(() => import('./browser/MobileSpacePane.js').then((m) => m.MobileSpacePane))
const SpacePane = lazyPanel(() => import('./browser/SpacePane.js').then((m) => m.SpacePane))
const AgentPane = lazyPanel(() => import('./agent/AgentPane.js').then((m) => m.AgentPane))
const DevicePane = lazyPanel(() => import('./device/DevicePane.js').then((m) => m.DevicePane))
const ScreenPane = lazyPanel(() => import('./screen/ScreenPane.js').then((m) => m.ScreenPane))
const ScenePane = lazyPanel(() => import('./scene/ScenePane.js').then((m) => m.ScenePane))
const LogPane = lazyPanel(() => import('./logs/LogPane.js').then((m) => m.LogPane))
const DbPane = lazyPanel(() => import('./connections/DbPane.js').then((m) => m.DbPane))
const FilesPane = lazyPanel(() => import('./files/FilesPane.js').then((m) => m.FilesPane))
const FileView = lazyPanel(() => import('./git/FileView.js').then((m) => m.FileView))
const RemoteFileView = lazyPanel(() => import('./files/RemoteFileView.js').then((m) => m.RemoteFileView))

const params = new URLSearchParams(location.search)
const mock = demoFrame || demoShell || params.get('mock') === '1'
/** 가짜 화면은 H.264가 아니라서 디코더도 가짜로 바꾼다. */
const screenDeps: { deps?: import('./device/device-stream.js').DeviceStreamDeps } = {}
const version = window.pitter?.appVersion ?? '0.0.0-dev'

function layoutStorage(who: WhoAmI) {
  try {
    if (mock) return params.get('restore') === '1' ? window.sessionStorage : undefined
    return who.kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return undefined
  }
}

const ready = (client: PitterClient, who: WhoAmI): Boot => ({
  kind: 'ready',
  store: createPitterStore(client, layoutStorage(who)),
  who,
})

/**
 * 맥북 창(세션 토큰)은 바로 붙는다. 토큰이 없으면 외부(폰)에서 연 것이라 기기 쿠키를 확인하고,
 * 등록 전이면 등록 화면을 보인다.
 */
async function boot(paired?: WhoAmI): Promise<Boot> {
  if (demoFrame && !paired) {
    if (params.get('scenario') === 'offline' && !reconnected) return { kind: 'offline' }
    if (params.get('scenario') === 'onboarding') {
      // Registration is shown before SettingsProvider mounts. The static demo has no saved look.
      const skin = storedSkin(params.get('skin'))
      const light = params.get('theme') === 'light'
      document.documentElement.dataset.skin = skin
      document.documentElement.classList.toggle('light', light)
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', SKIN_COLORS[skin][light ? 'light' : 'dark'].canvas)
      return { kind: 'pair' }
    }
  }
  if (paired && !mock) return ready(createHttpClient(), paired)
  if (mock) {
    const [{ createMockClient }, { mockChat }, { mockScreenDeps }] = await Promise.all([
      import('./api/mock.js'),
      import('./api/mock-chat.js'),
      import('./api/mock-screen.js'),
    ])
    screenDeps.deps = mockScreenDeps
    const client = createMockClient(params.get('device') === '1', mockChat(params.get('chat'), initialLanguage))
    return ready(client, await client.whoami())
  }
  if (sessionToken()) return ready(createHttpClient(), { kind: 'local' })
  try {
    const who = await deviceWhoami()
    return who ? ready(createHttpClient(), who) : { kind: 'pair' }
  } catch (e) {
    // 등록 문제가 아니라 서버에 닿지 못한 것이면 등록 화면 대신 연결 안 됨 화면을 보인다.
    if (e instanceof ServerUnreachable) return { kind: 'offline' }
    throw e
  }
}

const requested = params.get('lang') ?? localStorage.getItem('pitter.lang')
const initialLanguage = requested === 'en' || requested === 'ko' ? requested : pickDefaultLanguage(navigator.language)

let reconnected = false

function Root() {
  const [lang, setLang] = useState<Lang>(initialLanguage)
  const { state, retry, paired } = useBoot(boot)
  // html lang은 글꼴 선택과 줄바꿈에 쓰이므로 화면 언어와 맞춘다.
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  const pickLang = async (l: Lang) => {
    try {
      await loadLanguage(l)
    } catch (error) {
      log.record('global', error)
      if (state.kind === 'ready') state.store.notify(error)
      return
    }
    localStorage.setItem('pitter.lang', l)
    setLang(l)
  }
  return (
    <I18nProvider lang={lang}>
      {state.kind === 'pair' && (
        <PairScreen
          code={demoFrame ? 'ABCD2345' : (params.get('code') ?? '')}
          installHint={demoFrame || (isIOS(navigator.userAgent, navigator.maxTouchPoints) && !isStandalone())}
          computer={window.pitter?.remote === true}
          claim={mock ? async () => (await import('./api/mock.js')).createMockClient(true).whoami() : claimDevice}
          onDone={(who) => {
            // 등록 코드는 일회용이라 주소창에서 지운다.
            if (!demoFrame) history.replaceState(null, '', '/')
            paired(who)
          }}
        />
      )}
      {state.kind === 'offline' && (
        <OfflineScreen
          retry={() => {
            reconnected = true
            retry()
          }}
        />
      )}
      {state.kind === 'ready' && (
        <ReportSource.Provider
          value={{
            reports: state.store.client.reports,
            hosts: () => state.store.get().hosts,
            tab: () => {
              const { tabs, activeTabId } = state.store.get()
              return tabs.find((tab) => tab.id === activeTabId)?.kind
            },
          }}
        >
          <Recovery area="root">
            <Ready store={state.store} who={state.who} lang={lang} onLang={pickLang} />
          </Recovery>
        </ReportSource.Provider>
      )}
    </I18nProvider>
  )
}

/** 설정·사용량을 화면 전체에 준다. */
function Ready(props: { store: PitterStore; who: WhoAmI; lang: Lang; onLang(l: Lang): void }) {
  const hosts = usePitter(props.store, (s) => s.hosts)
  return (
    <SettingsProvider client={props.store.client} hosts={hosts} notify={props.store.notify}>
      <LinkProvider store={props.store}>
        <ApprovalInbox store={props.store}>
          <Shell {...props} />
        </ApprovalInbox>
        <MaintenanceCards store={props.store} />
        <CheckAlerts store={props.store} lang={props.lang} />
        {/* 창을 좁혀 모바일 화면으로 바뀌어도 닫히지 않게 화면 밖에 둔다. */}
        <ConnectionsRoot store={props.store} />
      </LinkProvider>
      <UnsavedGuard store={props.store} />
      <EndTerminalGuard store={props.store} />
      {props.who.kind === 'device' && (
        <UnlockSheet unlock={props.store.client.unlock} deviceName={props.who.deviceName ?? 'Pitter'} />
      )}
    </SettingsProvider>
  )
}

/** 폭으로 화면을 고른다. 폰 크기 맞춤은 등록한 기기의 모바일 화면에서만 한다. */
function Shell({ store, who, lang, onLang }: { store: PitterStore; who: WhoAmI; lang: Lang; onLang(l: Lang): void }) {
  const { t } = useI18n()
  const mobile = useMobileLayout()
  const phone = shouldPhoneFit(who, mobile)
  const keys = shouldShowKeys(who, mobile, useCoarsePointer())
  useEffect(() => {
    if (location.pathname === '/pair') history.replaceState(null, '', '/')
  }, [])
  // 원격 데스크톱(Windows)은 서버 알림을 이 화면 언어로 OS 알림에 띄운다.
  useEffect(() => {
    const notify = window.pitter?.notify
    if (!notify) return
    return store.onAlert((a) => {
      const text = alertText(lang, a)
      notify(text.title, text.body, a.tag, !!a.session, alertTarget(a))
    })
  }, [store, lang])
  useEffect(
    () => window.pitter?.onCommand?.((cmd) => cmd === 'reload' && reloadActive(store, () => location.reload())),
    [store],
  )
  if (mobile) {
    const note = phone
      ? who.keepPhoneSize
        ? t('mobile.phoneSizeKept')
        : who.restoreMinutes === 0
          ? t('mobile.phoneSizeNow')
          : t('mobile.phoneSize', { minutes: who.restoreMinutes ?? 5 })
      : undefined
    const renderTab = (tab: PaneTab, active: boolean) => {
      if (tab.kind === 'agent') return <AgentPane store={store} tab={tab} active={active} mobile />
      if (tab.kind === 'file') return <FileView store={store} tab={tab} readOnly={who.kind === 'device'} />
      if (tab.kind === 'device') return <DevicePane store={store} tab={tab} active={active} mobile />
      if (tab.kind === 'log') return <LogPane store={store} tab={tab} active={active} />
      if (tab.kind === 'db-query') return <DbPane store={store} tab={tab} />
      if (tab.kind === 'files') return <FilesPane store={store} tab={tab} />
      if (tab.kind === 'remote-file') return <RemoteFileView store={store} tab={tab} />
      if (tab.kind === 'view') return <MobileView store={store} tab={tab} active={active} />
      if (tab.kind === 'scene') return <ScenePane store={store} tab={tab} active={active} />
      if (tab.kind === 'screen') return <ScreenPane store={store} tab={tab} active={active} mobile {...screenDeps} />
      if (tab.kind === 'browser') return <BrowserPane store={store} tab={tab} active={active} />
      // 맥의 좁은 창에서는 페이지를 바로 놓을 수 있다.
      if (tab.kind === 'space')
        return window.pitter?.browser ? (
          <SpacePane store={store} tab={tab} active={active} />
        ) : (
          <MobileSpacePane store={store} tab={tab} active={active} />
        )
      // 폰에서는 분할 칸을 하나씩 보인다. 보이는 칸만 붙여 폰 크기가 그 칸에만 걸리게 한다.
      const pane = shownPane(tab)
      return pane ? (
        <TerminalPane
          key={`${pane.hostId}/${pane.terminalId}`}
          store={store}
          pane={pane}
          active={active}
          focus={false}
          mobile
          phone={phone}
          {...(note ? { note } : {})}
        />
      ) : null
    }
    return <MobileApp store={store} who={who} lang={lang} onLang={onLang} renderTab={renderTab} />
  }
  return (
    <DesktopApp
      store={store}
      version={version}
      who={who}
      lang={lang}
      onLang={onLang}
      renderTab={(tab, active, focused) =>
        tab.kind === 'agent' ? (
          <AgentPane store={store} tab={tab} active={active} />
        ) : tab.kind === 'file' ? (
          <FileView store={store} tab={tab} />
        ) : tab.kind === 'device' ? (
          <DevicePane store={store} tab={tab} active={active} />
        ) : tab.kind === 'log' ? (
          <LogPane local={who.kind === 'local'} store={store} tab={tab} active={active} />
        ) : tab.kind === 'db-query' ? (
          <DbPane store={store} tab={tab} />
        ) : tab.kind === 'files' ? (
          <ConnectionWorkspace store={store} tab={tab}>
            <FilesPane store={store} tab={tab} />
          </ConnectionWorkspace>
        ) : tab.kind === 'remote-file' ? (
          <RemoteFileView store={store} tab={tab} />
        ) : tab.kind === 'scene' ? (
          <ScenePane store={store} tab={tab} active={active} />
        ) : tab.kind === 'screen' ? (
          <ScreenPane store={store} tab={tab} active={active} {...screenDeps} />
        ) : tab.kind === 'browser' ? (
          <BrowserPane store={store} tab={tab} active={active} focused={focused} />
        ) : tab.kind === 'space' ? (
          <SpacePane store={store} tab={tab} active={active} />
        ) : tab.kind === 'view' ? null : ( // 작업 화면은 App이 그린다.
          <ConnectionWorkspace
            store={store}
            tab={tab}
            renderFiles={demoFrame ? (files) => <FilesPane store={store} tab={files} /> : undefined}
          >
            <SplitView
              tab={tab}
              onSelect={(pane) => store.showPane(tab.id, pane)}
              onSplit={(pane, direction) => void store.splitPane(tab.id, direction, pane).catch(store.notify)}
              onZoom={() => store.togglePaneZoom(tab.id)}
              onSwitch={(pane) => {
                const action = store.terminalMemory(pane).switchView
                if (!action) return false
                if (!action.disabled) action.run()
                return true
              }}
              onTabDrop={store.dropPane}
              onResize={(sizes, layout) => store.resizePanes(tab.id, sizes, layout)}
              renderPane={(pane, selected) => (
                // 서버는 등록한 기기를 폭과 상관없이 폰으로 붙인다. 화면도 같게 보아야 회전 뒤 크기가 맞는다.
                <TerminalPane
                  store={store}
                  pane={pane}
                  active={active}
                  tab={tab}
                  focus={focused && selected}
                  phone={who.kind === 'device'}
                  keys={keys}
                />
              )}
            />
          </ConnectionWorkspace>
        )
      }
    />
  )
}

// 폰에서 연 빌드는 홈 화면 앱(PWA)으로 설치할 수 있게 서비스 워커를 둔다.
const enablePwa =
  location.pathname !== '/studio' &&
  shouldRegister({
    token: !!sessionToken(),
    mock,
    dev: import.meta.env.DEV,
    remote: window.pitter?.remote === true,
    supported: 'serviceWorker' in navigator,
  })
if (enablePwa) addEventListener('load', () => registerServiceWorker(initialLanguage))

window.addEventListener('error', (event) => log.record('global', event.error))
window.addEventListener('unhandledrejection', (event) => log.record('rejection', event.reason))
const root = createRoot(document.getElementById('root')!, rootOptions)
if (demoShell) {
  void import('./demo/DemoShell.js').then(({ DemoShell }) => root.render(<DemoShell />))
} else
  void loadLanguage(initialLanguage).then(
    () =>
      root.render(
        <StrictMode>
          <I18nProvider lang={initialLanguage}>
            <ReloadNotice workers={enablePwa ? navigator.serviceWorker : undefined} />
            <Recovery area="root">{!demoFrame && location.pathname === '/studio' ? <Standalone /> : <Root />}</Recovery>
          </I18nProvider>
        </StrictMode>,
      ),
    (error) => {
      log.record('global', error)
      // The language file itself failed, so even the recovery boundary cannot translate yet.
      root.render(
        <button onClick={() => location.reload()}>{initialLanguage === 'ko' ? '다시 불러오기' : 'Reload'}</button>,
      )
    },
  )
