import { bindTabSwitch } from '../tab-switch.js'
import { pageKey } from '@pitter/protocol'
import { type BrowserHostEvents } from '@pitter/server'
import { clipboard, dialog, Menu, type WebContents } from 'electron'
import { extensionItems, pageMenu } from '../browser-menu.js'
import { SWIPE_SHOW } from '../swipe/channels.js'
import { trackSwipe } from '../swipe/track.js'
import {
  type Page,
  DOCS,
  ERR_ABORTED,
  WHEEL_MS,
  isCopy,
  isLoopback,
  ROUTE_ERRORS,
  type HostState,
  type HostRuntime,
} from './contracts.js'

type Report = (patch: Parameters<BrowserHostEvents['state']>[1]) => void
export function createWatch(state: HostState, runtime: () => HostRuntime) {
  const watch = (p: Page) => {
    const wc = p.view.webContents
    // After navigating to an address, remember its origin.
    const seen = () => {
      const from = wc.isDestroyed() ? '' : runtime().origin(wc.getURL())
      if (/^https?:/.test(from)) runtime().visited(p.jar).add(from)
      runtime().touch(p)
    }
    // 같은 ID로 다시 연 페이지에는 이전 페이지의 이벤트를 반영하지 않는다.
    const tell = (patch: Parameters<BrowserHostEvents['state']>[1]) => {
      if (runtime().pages.get(p.id) === p) state.events?.state(p.id, patch)
    }
    inputs(p, wc, state, runtime, tell)
    navigation(p, wc, seen, state, runtime, tell)
  }
  return { watch }
}
function inputs(p: Page, wc: WebContents, state: HostState, runtime: () => HostRuntime, tell: Report) {
  const onInput = (type: string) => {
    if (type !== 'mouseDown' && type !== 'keyDown' && type !== 'rawKeyDown') return
    p.input = { at: Date.now(), popup: false }
    console.error('[1420]', Date.now(), 'input', type, 'quiet', !!p.quiet)
    delete p.quiet
  }
  if (p.owner === 'user')
    wc.on('console-message', (e) => {
      if (runtime().pages.get(p.id) !== p) return
      const at = e.sourceId ? `${e.sourceId.split(/[?#]/)[0]!.split('/').at(-1)}:${e.lineNumber}` : ''
      const level = e.level === 'warning' ? 'warn' : e.level
      state.events?.console(p.id, { level, text: e.message, ...(at ? { from: at } : {}) })
    })
  wc.on('focus', () => {
    if (!p.placed) return
    state.opts.focused(p.id, p.owner === 'agent' ? p.spaceId : undefined)
    // The current tab an extension sees is the page in use among those side by side.
    if (runtime().profileOf(p.jar)) runtime().ext.active(p.id)
  })
  wc.on('before-mouse-event', (e, m) => {
    onInput(m.type)
    if (!runtime().byUser(p) || !p.placed) return
    // Side buttons. Not in Electron's types, but they arrive as 'back' and 'forward'.
    const button = m.button as string | undefined
    if (m.type === 'mouseUp' && button === 'back') return wc.navigationHistory.goBack()
    if (m.type === 'mouseUp' && button === 'forward') return wc.navigationHistory.goForward()
    const to = m.type === 'mouseWheel' ? runtime().wheelZoom(m as Electron.MouseWheelInputEvent) : undefined
    if (!to) return
    e.preventDefault()
    if (Date.now() - (p.wheel ?? 0) < WHEEL_MS) return
    p.wheel = Date.now()
    state.events?.zoomBy(p.id, to)
  })
  if (p.owner === 'user') {
    wc.on('update-target-url', (_e, url) => p.placed && state.opts.hover(p.id, url))
    wc.on('audio-state-changed', (e) => {
      if (!e.audible) p.quietAt = Date.now()
      tell({ audible: e.audible })
    })
    wc.on('page-favicon-updated', (_e, icons) => {
      const icon = icons[0]
      if (icon) tell({ icon })
    })
    wc.on('dom-ready', () => runtime().fitWidth(p))
    const can = (to: 'back' | 'forward') =>
      to === 'back' ? wc.navigationHistory.canGoBack() : wc.navigationHistory.canGoForward()
    trackSwipe({
      contents: wc,
      isSuppressed: () => !p.placed || !runtime().byUser(p),
      canNavigate: can,
      onUpdate: (u) => {
        if (wc.isDestroyed()) return
        wc.send(SWIPE_SHOW, u.kind === 'progress' ? { direction: u.direction, progress: u.progress } : null)
        if (u.kind !== 'commit' || !can(u.direction)) return
        if (u.direction === 'back') wc.navigationHistory.goBack()
        else wc.navigationHistory.goForward()
      },
    })
  }
  wc.on('before-input-event', (e, k) => {
    onInput(k.type)
    const down = k.type === 'keyDown' || k.type === 'rawKeyDown'
    if (down && [...k.key].length === 1 && !k.meta && !k.control) p.dirty = true
    if (down && runtime().byUser(p) && p.placed && isCopy(k)) void runtime().copyKey(p)
    const key = down && runtime().byUser(p) && p.placed ? pageKey(k, process.platform === 'darwin') : undefined
    if (!key) return
    e.preventDefault()
    runtime().onKey(p, key)
  })
  wc.on('enter-html-full-screen', () => {
    const w = state.opts.window()
    if (!p.placed || !w) return
    p.full = true
    const fill = () => {
      const [width = 0, height = 0] = w.getContentSize()
      if (p.full && !wc.isDestroyed()) p.view.setBounds({ x: 0, y: 0, width, height })
    }
    fill()
    p.view.setBorderRadius(0)
    w.on('resize', fill)
    wc.once('leave-html-full-screen', () => {
      w.off('resize', fill)
      delete p.full
      p.view.setBorderRadius(8)
      runtime().lay(p)
    })
  })
  wc.on('context-menu', (_e, params) => {
    const w = state.opts.window()
    if (!runtime().byUser(p) || !p.placed || !w) return
    const items = pageMenu(
      params,
      {
        ko: state.opts.ko(),
        search: state.opts.search(),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      },
      {
        back: () => wc.navigationHistory.goBack(),
        forward: () => wc.navigationHistory.goForward(),
        reload: () => wc.reload(),
        replace: (word) => wc.replaceMisspelling(word),
        learn: (word) => void wc.session.addWordToSpellCheckerDictionary(word),
        openTab: (url) => state.events?.openFrom(p.id, { url }, true),
        external: runtime().openExternal,
        copy: (text) => clipboard.writeText(text),
        copyImage: () => wc.copyImageAt(params.x, params.y),
        saveImage: (url) => wc.downloadURL(url),
        search: (text) => state.events?.openFrom(p.id, { search: text }, false),
        print: () => wc.print({}),
        inspect: () =>
          void (runtime().docks.isOpen(p.id, wc) ? Promise.resolve() : runtime().openDevTools(p, 'dock')).then(
            () => !wc.isDestroyed() && wc.inspectElement(params.x, params.y),
          ),
      },
    )
    const added = runtime().profileOf(p.jar) ? runtime().ext.engine()?.pageMenu(wc, params) : undefined
    if (added) items.push(...extensionItems(added, (c) => runtime().ext.engine()?.menuClick(c)))
    Menu.buildFromTemplate(items).popup({ window: w })
  })
  bindTabSwitch(wc, () => (p.placed && wc.isFocused() ? state.opts.window()?.webContents : undefined))
}
function navigation(
  p: Page,
  wc: WebContents,
  seen: () => void,
  state: HostState,
  runtime: () => HostRuntime,
  tell: Report,
) {
  // Do not overwrite an address that failed to open with the address at the time of stopping.
  let failed = false
  const report = () => {
    if (wc.isDestroyed() || failed || p.blank) return
    tell({
      url: wc.getURL() || 'about:blank',
      // For a blank page without a title, the address is given as the title.
      title: wc.getTitle() === 'about:blank' ? '' : wc.getTitle(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
    })
  }
  // Dropping a file the page does not take makes it navigate to that file. Do not turn the page being viewed into a blocked screen.
  wc.on('will-navigate', (e, url) => url.startsWith('file:') && e.preventDefault())
  wc.on('did-start-loading', () => tell({ loading: true }))
  // If the navigation ended as a download or was cancelled, return to the original address. The event for the previous load ending can arrive
  // after a new navigation starts, so check a moment later that it really stopped before reporting.
  wc.on('did-stop-loading', () => {
    runtime().touch(p)
    setTimeout(() => {
      if (wc.isDestroyed() || wc.isLoading()) return
      // Report the real address first, so an address that never finished opening is not left in the history.
      report()
      tell({ loading: false })
    }, 30)
  })
  wc.on('did-start-navigation', (d) => {
    if (!d.isMainFrame || d.isSameDocument) return
    failed = false
    console.error('[1420]', Date.now(), 'start', d.url, 'initiator', !!d.initiator)
    // Navigation from the address bar was done by the user.
    if (!d.initiator) delete p.quiet
    if (p.ask?.view.kind === 'auth') runtime().settle(p, { ok: false })
    if (p.owner === 'user') {
      state.opts.hover(p.id, '')
      // Switch to the site's color scheme before the new document is painted.
      runtime().look(p, d.url, state.events?.displayOf(d.url).scheme)
    }
    tell({ error: null })
  })
  wc.on('did-navigate', (_e, url) => {
    if (!p.blank || url === 'about:blank') return
    // Do not go back to the blank page shown first.
    delete p.blank
    wc.navigationHistory.clear()
  })
  // The document that showed the dialog is gone.
  wc.on('did-navigate', () => {
    p.doc++
    runtime().settle(p, { ok: false })
    if (p.post) p.dirty = true
    else delete p.dirty
    delete p.post
  })
  wc.on('did-navigate', report)
  wc.on('did-navigate', (_e, url) => {
    const d = p.owner === 'user' ? state.events?.displayOf(url) : undefined
    if (!d) return
    wc.setZoomFactor(d.zoom / 100)
    runtime().look(p, url, d.scheme)
    p.fit = d.fit
  })
  wc.on('did-navigate', seen)
  wc.on('did-navigate-in-page', (_e, _url, isMain) => isMain && report())
  wc.on('page-title-updated', (_e, title) => tell({ title: title === 'about:blank' ? '' : title }))
  wc.on('did-fail-load', (_e, code, text, url, isMain) => {
    if (!isMain || code === ERR_ABORTED) return
    delete p.blank
    failed = true
    const host = URL.parse(url)
    const trustable =
      p.owner === 'user' && p.cert !== undefined && host?.host === p.cert.host && isLoopback(host.hostname)
    const why = runtime().unrouted(p, code)
    tell({
      url,
      title: '',
      error: why ? ROUTE_ERRORS[why] : { code, text },
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      ...(trustable && text.startsWith('ERR_CERT') ? { trustable: true } : {}),
    })
  })
  wc.on('render-process-gone', (_e, d) => {
    runtime().settle(p, { ok: false })
    // Close a frozen agent page so the action waiting on it fails right away.
    if (p.owner === 'agent' && d.reason !== 'clean-exit') {
      const gone = runtime().forget(p)
      wc.close()
      if (gone) state.events?.closed(p.id)
    } else if (d.reason !== 'clean-exit')
      tell({ loading: false, error: { code: d.exitCode, text: `renderer ${d.reason}` } })
  })
  // Pages that prevent leaving: my tabs ask, agent pages just leave.
  wc.on('will-prevent-unload', (e) => {
    const w = state.opts.window()
    if (!runtime().byUser(p) || !w || !p.placed) return e.preventDefault()
    const ko = state.opts.ko()
    const stay = dialog.showMessageBoxSync(w, {
      type: 'question',
      message: ko
        ? '이 페이지를 나갈까요? 저장하지 않은 내용이 사라질 수 있어요.'
        : 'Leave this page? Unsaved changes may be lost.',
      buttons: ko ? ['나가기', '머무르기'] : ['Leave', 'Stay'],
      defaultId: 1,
      cancelId: 1,
    })
    if (stay === 0) e.preventDefault()
  })
  wc.on('destroyed', () => {
    if (runtime().forget(p)) state.events?.closed(p.id)
  })
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (p.jar === DOCS) {
      void runtime().askLeave(p, url)
      return { action: 'deny' }
    }
    // My tabs open one only after a press, and one per press. Keeps ads from filling the tabs.
    if (runtime().byUser(p)) {
      if (!runtime().recent(p) || p.input.popup) {
        state.events?.blocked(p.id, url)
        return { action: 'deny' }
      }
      p.input.popup = true
    }
    const id = state.events?.popup(p.id, url, disposition === 'background-tab')
    if (!id) return { action: 'deny' }
    const profile = runtime().profileOf(p.jar)
    if (profile && runtime().ext.partitionOf(profile)) runtime().ext.expect(wc.session)
    return {
      action: 'allow',
      // By default, closing the opening tab closes the new window too. Keep it, like ordinary browsers.
      outlivesOpener: true,
      // The webContents created by Electron must be used as is for the opener to stay connected (login popups).
      createWindow: (o) => {
        const made = (o as { webContents?: WebContents }).webContents
        const child = runtime().add({ id, spaceId: p.spaceId, owner: p.owner, jar: p.jar }, made)
        if (!made) void child.view.webContents.loadURL(url || 'about:blank').catch(() => {})
        state.events?.opened(id)
        return child.view.webContents
      },
    }
  })
}
