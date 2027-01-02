import { type BrowserFound, type PageKey } from '@pitter/protocol'
import type { WebContents } from 'electron'
import { openExternalLink } from '../open-external.js'
import { FIT_WORLD, fitWidthScript } from '../browser-fit.js'
import { pageAgent } from '../browser-identity.js'
import { applyEmulation, fitView, viewOf } from '../browser-emulate.js'
import {
  type Page,
  ICON_MAX,
  ICON_MS,
  NOTHING_TO_COPY,
  FIND_MS,
  type HostState,
  type HostRuntime,
} from './contracts.js'

export function createInput(state: HostState, host: () => HostRuntime) {
  const wheelZoom = (m: Electron.MouseWheelInputEvent): 'in' | 'out' | undefined => {
    const on = (names: string[]) => m.modifiers?.some((x) => names.includes(x)) ?? false
    if (on(['alt', 'shift']) || !m.deltaY) return undefined
    if (!on(process.platform === 'darwin' ? ['control', 'ctrl', 'meta', 'command', 'cmd'] : ['control', 'ctrl']))
      return undefined
    return m.deltaY < 0 ? 'in' : 'out'
  }

  const openExternal = (url: string) => void openExternalLink(url)

  const onKey = (p: Page, key: PageKey) => {
    const wc = p.view.webContents
    if (key === 'back') return wc.navigationHistory.goBack()
    if (key === 'forward') return wc.navigationHistory.goForward()
    if (key === 'hardReload') return wc.reloadIgnoringCache()
    if (key === 'devtools') return void openDevTools(p)
    if (key === 'zoomIn') return state.events?.zoomBy(p.id, 'in')
    if (key === 'zoomOut') return state.events?.zoomBy(p.id, 'out')
    if (key === 'zoomReset') return state.events?.zoomBy(p.id, 'reset')
    // The field to receive it is on the Pitter screen.
    state.opts.window()?.webContents.focus()
    state.opts.command(key)
  }

  /** Copy pressed without selected text is taken as picking an element to copy (same as orca). With selected text, the page copies it. */
  const copyKey = async (p: Page) => {
    const wc = p.view.webContents
    const frame = wc.focusedFrame ?? wc.mainFrame
    const empty: unknown = await frame.executeJavaScript(NOTHING_TO_COPY).catch(() => false)
    if (empty === true && p.placed && !wc.isDestroyed()) state.opts.command('copy')
  }
  /** Without to, it toggles. For my tabs it opens in the pane, for pages of a taken-over space in a separate window. */
  const openDevTools = async (p: Page, to?: 'dock' | 'window' | 'close') => {
    const wc = p.view.webContents
    to ??= host().docks.isOpen(p.id, wc) ? 'close' : 'dock'
    if (to === 'close') return host().docks.close(p.id, wc)
    return to === 'dock' && p.owner === 'user' ? host().docks.open(p.id, wc) : host().docks.detach(p.id, wc)
  }

  /** Matches the page bounds and the emulated size. */
  const lay = (p: Page) => {
    if (!p.area || p.full || host().lent.has(p.id)) return
    const view = viewOf(p.emulation.view)
    p.view.setBounds(view ? fitView(view, p.area) : p.area)
    p.hideLogins?.()
  }
  const emulate = (p: Page) => {
    lay(p)
    // While an element is being picked, the picker is attached. This is called again when it ends.
    if (inspecting.has(p.id) && !host().lent.has(p.id)) return
    // On the phone it is shown at the phone's size. Something else is attached, so do not detach.
    const now = host().lent.has(p.id) ? { ...p.emulation, view: undefined } : p.emulation
    const applying = applyEmulation(p.view, now, p.area, host().lent.has(p.id)).catch((e: unknown) => {
      if (host().pages.get(p.id) === p) console.error('[pitter] Could not apply screen emulation', e)
    })
    p.applyingDisplay = applying
    void applying.then(() => {
      if (p.applyingDisplay === applying) delete p.applyingDisplay
    })
  }
  const inspecting = new Set<string>()
  /** Pages being detached. */
  const releasing = new Map<string, Promise<void>>()
  /** Applies the color scheme and browser info for the address. */
  const look = (p: Page, url: string, scheme: 'light' | 'dark' | undefined) => {
    const now = p.emulation
    const next = pageAgent({ url, mobile: viewOf(now.view)?.mobile === true, mode: host().mode(), ua: host().agent })
    if (now.scheme === scheme && now.agent?.userAgent === next?.userAgent) return
    now.scheme = scheme
    now.agent = next
    emulate(p)
  }
  const fitWidth = (p: Page) => {
    const wc = p.view.webContents
    if (wc.isDestroyed()) return
    void wc.executeJavaScriptInIsolatedWorld(FIT_WORLD, [{ code: fitWidthScript(p.fit === true) }]).catch(() => {})
  }

  const icons = new Map<string, Promise<{ type: string; data: Uint8Array } | undefined>>()
  const fetchIcon = async (url: string, jar: string, login: boolean) => {
    await host().routes.get(jar)
    const r = await host()
      .sessionOf(jar, 'user')
      .fetch(url, {
        signal: AbortSignal.timeout(ICON_MS),
        ...(login ? {} : { credentials: 'omit' }),
      })
    const type = r.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
    if (!r.ok || !/^image\/[a-z0-9.+-]+$/i.test(type) || Number(r.headers.get('content-length') ?? 0) > ICON_MAX) {
      await r.body?.cancel().catch(() => {})
      return undefined
    }
    const data = new Uint8Array(await r.arrayBuffer())
    return data.length && data.length <= ICON_MAX ? { type, data } : undefined
  }

  /** The match count arrives in several parts. Returns the last one. */
  const find = (wc: WebContents, a: { text: string; next?: boolean; back?: boolean }): Promise<BrowserFound> =>
    new Promise((done) => {
      let last: BrowserFound = { active: 0, total: 0 }
      const end = () => {
        clearTimeout(limit)
        if (!wc.isDestroyed()) wc.off('found-in-page', on)
        done(last)
      }
      const on = (_e: unknown, r: Electron.Result) => {
        if (r.requestId !== id) return
        last = { active: r.activeMatchOrdinal, total: r.matches }
        if (r.finalUpdate) end()
      }
      const limit = setTimeout(end, FIND_MS)
      wc.on('found-in-page', on)
      // In Electron, findNext: true starts a new search and false moves to the next match of the current one.
      const id = wc.findInPage(a.text, { forward: !a.back, findNext: !a.next })
    })

  /** Deletes the cookies sent to this page and the data stored for this origin. */
  const forgetSite = async (p: Page): Promise<void> => {
    const wc = p.view.webContents
    const at = URL.parse(wc.getURL())
    if (!at || !/^https?:$/.test(at.protocol)) return
    const login = host().loginOf(p.jar)
    await login.ready()
    const { cookies } = wc.session
    for (const c of await cookies.get({ url: at.href })) {
      const host = c.domain?.replace(/^\./, '') ?? at.hostname
      await cookies.remove(`${c.secure ? 'https' : 'http'}://${host}${c.path ?? '/'}`, c.name)
    }
    await wc.session.clearStorageData({ origin: at.origin })
    delete login.storage[at.origin]
    host().visited(p.jar).delete(at.origin)
    login.touch()
    if (!wc.isDestroyed()) wc.reload()
  }

  return {
    wheelZoom,
    openExternal,
    onKey,
    copyKey,
    openDevTools,
    lay,
    emulate,
    inspecting,
    releasing,
    look,
    fitWidth,
    icons,
    fetchIcon,
    find,
    forgetSite,
  }
}
