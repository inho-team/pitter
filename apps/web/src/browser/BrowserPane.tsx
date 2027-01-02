import { useSharedPorts } from './use-shared-ports.js'
import { useBrowserPane, type BrowserPaneModel, type BrowserPaneProps } from './use-browser-pane.js'
import { DEVICE_UNREACHABLE } from '@pitter/protocol'
import { browserTabId } from '../api/store.js'
import { ExpandIcon } from '../theme/icons.js'
import { AddressBar } from './AddressBar.js'
import { BrowserMenu, DownloadsButton } from './BrowserTools.js'
import { DocDrop, DocStrip } from './Docs.js'
import { DevToolsSplit } from './DevToolsDock.js'
import { FindBar } from './FindBar.js'
import { HistoryDialog } from './HistoryDialog.js'
import { ImportDialog } from './ImportDialog.js'
import { LentTab } from './LentTab.js'
import { NewTabPage } from './NewTabPage.js'
import { PageAskBar } from './PageAskBar.js'
import { PasskeyBar } from './PasskeyBar.js'
import { PasswordsDialog } from './PasswordsDialog.js'
import { ProfilesDialog, profileName } from './ProfilesDialog.js'
import { SaveLoginBar } from './SaveLoginBar.js'
import { SiteSettings } from './SiteSettings.js'
import { ExtensionButtons } from './extensions/ExtensionButtons.js'
import { ExtensionPanelSplit } from './extensions/ExtensionPanelSplit.js'
import { ExtensionsDialog } from './extensions/ExtensionsDialog.js'

export { reloadActive } from './reload.js'

/** Chromium ERR_BLOCKED_BY_CLIENT: an address blocked by Pitter. */
const BLOCKED = -20

type VisiblePage = BrowserPaneModel & { page: NonNullable<BrowserPaneModel['page']>; via: string | undefined }

/** My browser tab (mockup section 4.3). The desktop app draws the page over this pane; this only reports the position. */
export function BrowserPane(props: BrowserPaneProps) {
  const model = useBrowserPane(props)
  const { focused, t, pageId, api, page, hosts, selected, login, pick, voice, tell, act, local } = model
  const shared = useSharedPorts(props.store.client.remote?.execution, local && props.active ? page?.url : undefined)
  if (!page) return null
  if (page.remote) return <LentTab page={page} reclaim={() => api.reclaim(pageId).catch(tell)} />
  const host = hosts.find((h) => h.id === selected?.hostId)
  /** The other device that opens localhost. Its name is unknown if it was unregistered. */
  const via = page.via && ([...hosts, ...shared].find((h) => h.id === page.via)?.name ?? t('browser.viaGone'))
  const elsewhere = local && !page.via && host && !host.isLocal ? host : undefined
  const current = { ...model, page, via }
  return (
    <div
      data-active-pane={focused || undefined}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12 }}
    >
      {addressBar(current)}
      {pageNotices(current)}
      {browserDialogs(current)}
      {pick.below}
      {voice.below}
      {login && (
        <div role="note" style={{ padding: '6px 10px 0', fontSize: 12, color: 'var(--muted)' }}>
          {t(login === 'locked' ? 'browser.loginLocked' : 'browser.loginOff')}
          {login === 'off' && (
            <button
              onClick={() => void api.resetLogin().catch(tell)}
              style={{ marginLeft: 8, color: 'var(--text)', textDecoration: 'underline' }}
            >
              {t('browser.loginReset')}
            </button>
          )}
        </div>
      )}
      {!page.via &&
        shared.map((peer) => (
          <div className="browser-strip" key={peer.id}>
            <button type="button" className="text" onClick={() => act({ do: 'via', host: peer.id })}>
              {t('browser.viaOpen', { host: peer.name })}
            </button>
          </div>
        ))}
      {elsewhere && (
        <div role="note" className="browser-strip">
          <span className="browser-clip" style={{ flex: 1 }}>
            {t('browser.localhost', { host: elsewhere.name })}
          </span>
          <button type="button" className="text" onClick={() => act({ do: 'via', host: elsewhere.id })}>
            {t('browser.viaOpen', { host: elsewhere.name })}
          </button>
        </div>
      )}
      {pageArea(current)}
    </div>
  )
}

function addressBar(model: VisiblePage) {
  const {
    store,
    tab,
    focused,
    t,
    beside,
    pageId,
    api,
    page,
    selected,
    pick,
    voice,
    tell,
    downloads,
    search,
    addressing,
    setSettings,
    prefs,
    profiles,
    setManaging,
    setImporting,
    passwords,
    setVault,
    extensions,
    setExtending,
    bar,
    pages,
    link,
    act,
    open,
    local,
    via,
  } = model
  return (
    <AddressBar
      api={api}
      page={page}
      active={focused}
      history={search}
      focus={addressing}
      link={link}
      open={pages}
      host={selected?.hostId}
      onSwitch={(id) => store.activate(browserTabId(id))}
    >
      {beside && (
        <button
          aria-label={t('link.collapse')}
          title={t('link.collapse')}
          onClick={() => {
            store.fillWith(tab.id)
          }}
        >
          <ExpandIcon size={14} />
        </button>
      )}
      {via && (
        <span className="browser-chip" title={t('browser.via', { host: via })}>
          {via}
        </span>
      )}
      {page.profile && (
        <button type="button" className="browser-chip" onClick={() => setManaging(true)}>
          {profileName(profiles, page.profile, t)}
        </button>
      )}
      {pick.button}
      {voice.button}
      {extensions && bar && (
        <ExtensionButtons
          api={extensions}
          pageId={pageId}
          bar={bar}
          onManage={() => setExtending(true)}
          onFail={(text) => store.notify(new Error(text))}
        />
      )}
      <DownloadsButton api={api} list={downloads} />
      <BrowserMenu
        page={page}
        {...(via && local ? { onHere: () => act({ do: 'via', host: null }) } : {})}
        search={search}
        act={act}
        onFind={() => open('find')}
        onHistory={() => open('history')}
        prefs={prefs}
        onPrefs={(p) => void api.setPrefs(p).catch(tell)}
        onSettings={() => setSettings(true)}
        profiles={profiles}
        onProfile={(id) => void api.switchProfile(pageId, id).catch(tell)}
        onProfiles={() => setManaging(true)}
        onImport={() => setImporting(true)}
        {...(passwords ? { onPasswords: () => setVault(true) } : {})}
        {...(extensions ? { onExtensions: () => setExtending(true) } : {})}
        onSearch={(engine) => void api.setSearch(engine).catch(tell)}
      />
    </AddressBar>
  )
}

function browserDialogs(model: VisiblePage) {
  const {
    store,
    pageId,
    api,
    page,
    selected,
    tell,
    history,
    setHistory,
    settings,
    setSettings,
    prefs,
    profiles,
    managing,
    setManaging,
    importing,
    setImporting,
    passwords,
    vault,
    setVault,
    offer,
    extensions,
    extending,
    setExtending,
    place,
  } = model
  return (
    <>
      {offer && passwords && (
        <SaveLoginBar key={offer.id} api={passwords} offer={offer} onFail={(text) => store.notify(new Error(text))} />
      )}
      {vault && passwords && (
        <PasswordsDialog api={passwords} profiles={profiles} profile={page.profile} onClose={() => setVault(false)} />
      )}
      {extending && extensions && (
        <ExtensionsDialog
          api={extensions}
          profiles={profiles}
          profile={page.profile}
          onClose={() => setExtending(false)}
        />
      )}
      {settings && <SiteSettings api={api} url={page.url} profile={page.profile} onClose={() => setSettings(false)} />}
      {managing && (
        <ProfilesDialog
          api={api}
          profiles={profiles}
          prefs={prefs}
          project={place?.project}
          onClose={() => setManaging(false)}
        />
      )}
      {importing && (
        <ImportDialog api={api} profiles={profiles} into={page.profile} onClose={() => setImporting(false)} />
      )}
      {history && (
        <HistoryDialog
          api={api}
          onClose={() => setHistory(false)}
          onOpen={(url) => {
            setHistory(false)
            void api.navigate(pageId, url, false, selected?.hostId).catch(tell)
          }}
        />
      )}
    </>
  )
}

function pageArea(model: VisiblePage) {
  const {
    store,
    active,
    t,
    pageId,
    api,
    page,
    selected,
    blank,
    show,
    area,
    still,
    pick,
    tell,
    extensions,
    panel,
    act,
    retry,
    via,
  } = model
  return (
    <ExtensionPanelSplit api={extensions} panel={panel} show={active}>
      <DevToolsSplit pageId={pageId} open={page.devtools === true} show={active} act={act}>
        <div
          ref={area}
          data-rect="page"
          style={{
            flex: 1,
            minWidth: 0,
            position: 'relative',
            overflow: 'hidden',
            borderRadius: 8,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            color: 'var(--muted)',
          }}
        >
          {page.error ? (
            <>
              <span style={{ fontSize: 14, color: 'var(--text)' }}>{t('browser.failed')}</span>
              <span
                className={page.error.code === BLOCKED || page.error.code === DEVICE_UNREACHABLE ? undefined : 'mono'}
                style={{ fontSize: 12 }}
              >
                {page.error.code === BLOCKED
                  ? t(via ? 'browser.viaBlocked' : 'browser.blockedPage')
                  : page.error.code === DEVICE_UNREACHABLE && via
                    ? t('browser.viaDown', { host: via })
                    : page.error.text}
              </span>
              <button
                onClick={() => void api.navigate(pageId, page.url).catch(tell)}
                style={{
                  height: 32,
                  padding: '0 14px',
                  marginTop: 4,
                  borderRadius: 8,
                  border: '1px solid var(--ui-line)',
                  color: 'var(--text)',
                }}
              >
                {t('browser.retry')}
              </button>
              {retry && <span style={{ fontSize: 12 }}>{t('browser.retrying')}</span>}
              {page.trustable && (
                <button
                  onClick={() => act({ do: 'trust' })}
                  style={{ height: 28, fontSize: 12, color: 'var(--text)', textDecoration: 'underline' }}
                >
                  {t('browser.trust')}
                </button>
              )}
            </>
          ) : blank ? (
            <NewTabPage
              store={store}
              onOpen={(url, at) => void api.navigate(pageId, url, false, at ?? selected?.hostId).catch(tell)}
            />
          ) : null}
          {pick.over}
          <DocDrop store={store} active={active} />
          {show && still && (
            <img
              data-still
              alt=""
              src={still}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
            />
          )}
        </div>
      </DevToolsSplit>
    </ExtensionPanelSplit>
  )
}

function pageNotices(model: VisiblePage) {
  const { t, pageId, api, page, show, finding, setFinding, act } = model
  return (
    <>
      {finding > 0 && show && (
        <FindBar api={api} pageId={pageId} url={page.url} focus={finding} onClose={() => setFinding(0)} />
      )}
      {page.blocked && (
        <div role="status" className="browser-strip">
          <span className="browser-clip" title={page.blocked} style={{ flex: 1 }}>
            {t('browser.popupBlocked', { host: URL.parse(page.blocked)?.host ?? page.blocked })}
          </span>
          <button type="button" className="text" onClick={() => act({ do: 'popup', open: true })}>
            {t('browser.popupOpen')}
          </button>
          <button type="button" className="text" onClick={() => act({ do: 'popup', open: false })}>
            {t('browser.popupDismiss')}
          </button>
        </div>
      )}
      {page.doc?.problem && <DocStrip problem={page.doc.problem} act={act} />}
      {page.prompt && <PageAskBar key={page.prompt.id} ask={page.prompt} act={act} />}
      <PasskeyBar page={page} act={act} />
    </>
  )
}
