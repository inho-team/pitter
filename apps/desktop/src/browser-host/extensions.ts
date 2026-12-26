import { DOC_SCHEME, pageKey } from '@pitter/protocol'
import { BrowserWindow, session, WebContentsView, type WebContents } from 'electron'
import { createExtensions } from '../extensions/index.js'
import { trackPasskeys } from '../passkeys/requests.js'
import { type Page, DOCS, AT, baseOf, type Rect, type Opening, type HostState, type HostRuntime } from './contracts.js'

export function createPageViews(state: HostState, host: () => HostRuntime) {
  /** For each place whose session is being switched, the pages to open when done. Opening one midway crashes the renderer. */
  const held = new Map<string, Map<string, Opening>>()
  const ext = createExtensions({
    files: state.opts.extensions.files,
    dir: state.opts.extensions.dir,
    quiet: state.opts.extensions.quiet,
    home: state.opts.extensions.home,
    window: state.opts.window,
    ko: state.opts.ko,
    move: (profile, swap) => host().move(profile, swap),
    labelOf: (profile) => state.events?.profileName(profile) ?? (state.opts.ko() ? '기본 프로필' : 'Default profile'),
    openTab: (o) => {
      if (!state.events) throw new Error('Not connected yet.')
      const id = state.events.openTab({ profile: o.profile, url: o.url, background: !o.active })
      if (o.active) state.opts.extensions.show(id)
      return id
    },
    closeTab: (id) => state.events?.closeTab(id),
    showTab: state.opts.extensions.show,
    panels: (ids) => {
      for (const id of panels.keys()) if (!ids.includes(id)) dropPanel(id)
    },
    panelKeys: (wc, page) => {
      const on = (e: Electron.Event, k: Electron.Input) => {
        const p = host().pages.get(page() ?? '')
        const key = p && k.type === 'keyDown' ? pageKey(k, process.platform === 'darwin') : undefined
        if (!key) return
        e.preventDefault()
        host().onKey(p!, key)
      }
      wc.on('before-input-event', on)
      return () => void (wc.isDestroyed() || wc.off('before-input-event', on))
    },
  })
  /** Side panel opened by an extension. Created when the screen first reports its bounds. */
  const panels = new Map<string, { view: WebContentsView; window?: BrowserWindow }>()
  const unplacePanel = (d: { view: WebContentsView; window?: BrowserWindow }) => {
    if (d.window && !d.window.isDestroyed()) d.window.contentView.removeChildView(d.view)
    delete d.window
  }
  const dropPanel = (id: string) => {
    const d = panels.get(id)
    if (!d) return
    panels.delete(id)
    unplacePanel(d)
    const wc = d.view.webContents as WebContents | undefined
    if (wc && !wc.isDestroyed()) wc.close()
  }
  const placePanel = (id: string, w: BrowserWindow, bounds: Rect | null) => {
    let d = panels.get(id)
    if (!bounds) return void (d && unplacePanel(d))
    if (!d) {
      let view: WebContentsView | undefined
      ext.engine()?.panel(id, (partition) => {
        const ses = session.fromPartition(partition)
        view = ext.make(
          ses,
          () => new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true } }),
        )
        return view.webContents
      })
      if (!view) return
      panels.set(id, (d = { view }))
      view.webContents.once('destroyed', () => dropPanel(id))
    }
    d.view.setBounds(bounds)
    if (d.window === w) return
    unplacePanel(d)
    d.window = w
    w.contentView.addChildView(d.view)
  }

  const add = (p: Pick<Page, 'id' | 'spaceId' | 'owner' | 'jar'>, webContents?: WebContents): Page => {
    const ses = host().sessionOf(p.jar, p.owner)
    const make = () =>
      new WebContentsView({
        ...(webContents ? { webContents } : {}),
        webPreferences: {
          session: ses,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          // Attach the preload to inner frames too. Login forms are often iframes from another site. Node stays off.
          nodeIntegrationInSubFrames: true,
          // Keeps pages that open or navigate in the background from taking my input focus.
          focusOnNavigation: false,
          ...(p.owner === 'agent' ? { backgroundThrottling: false } : { safeDialogs: true }),
        },
      })
    const profile = host().profileOf(p.jar)
    const extended = profile !== undefined && ext.partitionOf(profile) !== undefined
    const view = extended ? ext.make(ses, make) : make()
    view.setBackgroundColor('#ffffff')
    // Corners of the page area from section 4.3 of the design draft.
    if (p.owner === 'user') view.setBorderRadius(8)
    const page: Page = {
      ...p,
      view,
      placed: false,
      hidden: 0,
      input: { at: 0, popup: false },
      emulation: {},
      turns: [],
      doc: 0,
    }
    host().pages.set(p.id, page)
    if (p.jar !== DOCS)
      page.passkeys = trackPasskeys(view.webContents, (passkey) => {
        if (host().pages.get(p.id) === page) state.events?.state(p.id, { passkey })
      })
    if (p.owner === 'agent') {
      // Alert dialogs are answered over CDP, not shown on the user's screen. Without this, Electron opens a window.
      view.webContents.removeAllListeners('-run-dialog')
      view.webContents.debugger.attach('1.3')
      // Keep the user from hearing sound from a page that is not visible.
      view.webContents.setAudioMuted(!host().taken.has(p.spaceId))
      host().toStage(page)
    } else {
      host().takeDialogs(page)
      if (p.jar === DOCS) shutIn(page)
      else
        page.hideLogins = host().passwords.attach({
          id: p.id,
          jar: baseOf(p.jar),
          away: p.jar.includes(AT),
          wc: view.webContents,
          placed: () => page.placed,
          bounds: () => view.getBounds(),
        }).hide
    }
    host().watch(page)
    if (extended) ext.opened(p.id, profile, view.webContents)
    return page
  }

  /** Keeps a previewed document from reaching outside. Only for web links the user clicked, shows the address and asks. */
  const shutIn = (p: Page) => {
    const wc = p.view.webContents
    // WebRTC does not pass through the place that blocks requests.
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const leave = (e: { preventDefault(): void }, url: string) => {
      // The origin of every non-web address is 'null', so compare by name.
      if (url.startsWith(`${DOC_SCHEME}://${URL.parse(wc.getURL())?.host}/`)) return
      e.preventDefault()
      void askLeave(p, url)
    }
    wc.on('will-navigate', (e, url) => leave(e, url))
    wc.on('will-redirect', (e, url) => leave(e, url))
  }
  const askLeave = async (p: Page, url: string) => {
    if (!/^https?:/.test(url) || !host().recent(p) || !host().seen(p)) return
    const { ok } = await host().askOver(p, { kind: 'link', from: p.view.webContents.getURL(), url })
    if (ok) state.events?.openFrom(p.id, { url }, false)
  }

  return { held, ext, panels, unplacePanel, placePanel, add, askLeave }
}
