import { forgetNetwork } from './network.js'
import { BROWSER_AGENT_SIZE } from '@pitter/protocol'
import { BrowserWindow, type WebContents } from 'electron'
import { type Page, type HostState, type HostRuntime } from './contracts.js'

export function createPlacement(state: HostState, host: () => HostRuntime) {
  const pageOf = (wc: WebContents | null) =>
    wc ? [...host().pages.values()].find((p) => p.view.webContents === wc) : undefined
  const live = (pageId: string) => {
    const wc = host().pages.get(pageId)?.view.webContents
    return wc && !wc.isDestroyed() ? wc : undefined
  }
  /** The Pitter screen can place only my pages and pages of spaces I took over. */
  const placeable = (pageId: unknown) => {
    const p = typeof pageId === 'string' ? host().pages.get(pageId) : undefined
    return p && host().byUser(p) && !host().lent.has(p.id) && !p.view.webContents.isDestroyed() ? p : undefined
  }

  /** Transparent window that holds agent pages. A window that is not shown does not send frames (stage 0). */
  const agentStage = (): BrowserWindow => {
    if (state.stage && !state.stage.isDestroyed()) {
      if (!state.stage.isVisible()) state.stage.showInactive()
      return state.stage
    }
    state.stage = new BrowserWindow({
      ...BROWSER_AGENT_SIZE,
      show: false,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      title: 'Pitter browser',
      // A remote screen can be taller than this Mac's screen.
      enableLargerThanScreen: true,
    })
    state.stage.setOpacity(0)
    state.stage.setIgnoreMouseEvents(true)
    state.stage.excludedFromShownWindowsMenu = true
    if (process.platform === 'darwin') state.stage.setHiddenInMissionControl(true)
    state.stage.showInactive()
    return state.stage
  }

  const detach = (p: Page) => {
    if (!p.placed) return
    p.placed = false
    p.hideLogins?.()
    const w = state.opts.window()
    if (w && !w.isDestroyed()) {
      // The Pitter screen (a dialog's input, for example) takes over the input the page was receiving.
      const wc = p.view.webContents
      const focused = !wc.isDestroyed() && wc.isFocused()
      w.contentView.removeChildView(p.view)
      if (focused) w.webContents.focus()
    }
    if (host().staged(p) && host().pages.has(p.id)) toStage(p)
  }
  /** Sets the size of a page in the transparent window. Parts outside the window are not painted, so the window is resized too. */
  const fit = (p: Page) => {
    const size =
      host().sizes.get(p.id) ?? (p.owner === 'agent' ? host().sizes.get(p.spaceId) : undefined) ?? BROWSER_AGENT_SIZE
    const all = [BROWSER_AGENT_SIZE, ...host().sizes.values()]
    agentStage().setContentSize(Math.max(...all.map((s) => s.width)), Math.max(...all.map((s) => s.height)))
    p.view.setBounds({ x: 0, y: 0, ...size })
  }
  /** Puts a page in the transparent window. */
  const toStage = (p: Page) => {
    p.view.setBorderRadius(0)
    fit(p)
    agentStage().contentView.addChildView(p.view)
  }

  /** Removes it from the transparent window. Hides the window when no page is left. */
  const offStage = (p: Page) => {
    if (!state.stage || state.stage.isDestroyed()) return
    state.stage.contentView.removeChildView(p.view)
    // Hide and reuse it instead of destroying it. Destroying the window while a page closes can rarely hit a Chromium check and crash the app.
    if (![...host().pages.values()].some((x) => x !== p && host().staged(x))) state.stage.hide()
  }

  /** Removes it from the list and clears its place. */
  /** Returns whether this page was destroyed. After sleeping and reopening quickly there is a new page with the same id, so the id alone is not enough. */
  const forget = (p: Page): boolean => {
    if (host().pages.get(p.id) !== p) return false
    host().settle(p, { ok: false })
    p.passkeys?.forget()
    forgetNetwork(p.view.webContents)
    host().pages.delete(p.id)
    host().ext.gone(p.id)
    void host().docks.drop(p.id)
    detach(p)
    if (host().staged(p)) offStage(p)
    host().sizes.delete(p.id)
    if (p.owner === 'user') host().lent.delete(p.id)
    return true
  }

  return { pageOf, live, placeable, detach, fit, toStage, offStage, forget }
}
