import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { insertDictation } from '../browser-dictation.js'
import { cdpOf, isOpen, loadedOf } from '../browser-cdp.js'
import { debugNetwork } from './network.js'
import { holdMouse } from '../browser-hold.js'
import { remoteHands } from '../browser-lend.js'
import {
  DICTATION_MAX,
  SHOT_PAD,
  repainted,
  type DesktopBrowserHost,
  DOCS,
  DEVTOOLS,
  PANEL,
  type HostState,
  type HostRuntime,
} from './contracts.js'

export function createInspect(
  state: HostState,
  runtime: HostRuntime,
): Pick<
  DesktopBrowserHost,
  | 'debugNetwork'
  | 'cdp'
  | 'inspect'
  | 'holdMouse'
  | 'focus'
  | 'shot'
  | 'dropSpace'
  | 'place'
  | 'capture'
  | 'insertText'
  | 'passwords'
  | 'extensions'
  | 'windowMade'
  | 'detachAll'
  | 'tick'
> {
  return {
    debugNetwork: (pageId, action) => {
      const p = runtime.pages.get(pageId)
      const wc = p?.owner === 'user' && p.jar !== DOCS && runtime.live(pageId)
      if (!wc) throw new Error('Open one of your browser tabs and try again.')
      return debugNetwork(wc, action)
    },
    cdp: async (pageId) => {
      const p = runtime.pages.get(pageId)
      if (p?.owner !== 'agent') throw new Error(`Not an agent page: ${pageId}`)
      await p.ready
      return cdpOf(p.view)
    },
    inspect: async (pageId) => {
      // If the previous user is about to detach, attach anew after it does.
      await runtime.releasing.get(pageId)
      const p = runtime.pages.get(pageId)
      const wc = p?.owner === 'user' ? runtime.live(pageId) : undefined
      if (!wc) throw new Error(`Not my page: ${pageId}`)
      const { debugger: dbg } = wc
      // If something is already attached, such as developer tools, it fails here.
      if (!dbg.isAttached()) dbg.attach('1.3')
      runtime.inspecting.add(pageId)
      const cdp = { ...cdpOf(p!.view), loaded: () => loadedOf(wc) }
      const hands = {
        pressed: () => {
          p!.input = { at: Date.now(), popup: false }
          delete p!.quiet
        },
        typed: () => void (p!.dirty = true),
      }
      return {
        cdp: runtime.lent.has(pageId) ? remoteHands(cdp, hands) : cdp,
        // This is easily called right when the last reply arrives. Detaching while Electron delivers an event crashes the app, so detach after delivery.
        done: () => {
          const work = new Promise<void>((ok) => setImmediate(ok)).then(() => {
            runtime.inspecting.delete(pageId)
            if (runtime.releasing.get(pageId) === work) runtime.releasing.delete(pageId)
            if (!isOpen(p!.view, wc)) return
            // Clear the settings left by picking, and reattach if something was being emulated.
            if (dbg.isAttached()) dbg.detach()
            runtime.emulate(p!)
          })
          runtime.releasing.set(pageId, work)
        },
      }
    },
    holdMouse: (pageId, keys) => {
      const p = runtime.pages.get(pageId)
      const wc = runtime.live(pageId)
      if (!p || !wc) throw new Error(`Page not found: ${pageId}`)
      return holdMouse({ wc, view: p.view, window: state.opts.window }, keys)
    },
    focus: (pageId) => runtime.live(pageId)?.focus(),
    shot: async (pageId, rect) => {
      const p = runtime.pages.get(pageId)
      const wc = runtime.live(pageId)
      if (!p?.placed || !wc) return ''
      // The renderer's animation frame and the update of the composited screen happen at different times.
      // The first capture may still hold the previous screen, so read only one pixel, discard it, and wait for a repaint.
      await wc.capturePage({ x: 0, y: 0, width: 1, height: 1 }).catch(() => {})
      if (!p.placed || wc.isDestroyed()) return ''
      if (!(await repainted(wc))) return ''
      if (!p.placed || wc.isDestroyed()) return ''
      const zoom = wc.getZoomFactor()
      const view = p.view.getBounds()
      const left = Math.max(0, Math.floor((rect.x - SHOT_PAD) * zoom))
      const top = Math.max(0, Math.floor((rect.y - SHOT_PAD) * zoom))
      const width = Math.min(view.width, Math.ceil((rect.x + rect.width + SHOT_PAD) * zoom)) - left
      const height = Math.min(view.height, Math.ceil((rect.y + rect.height + SHOT_PAD) * zoom)) - top
      if (width < 1 || height < 1) return ''
      const image = await wc.capturePage({ x: left, y: top, width, height })
      return image.isEmpty() ? '' : image.toPNG().toString('base64')
    },
    dropSpace: async (spaceId) => {
      const jars = [...runtime.sessions.keys()].filter((j) => j === spaceId || j.startsWith(spaceId + ':'))
      const sessions = jars.map((j) => runtime.sessions.get(j)!)
      for (const jar of jars) {
        runtime.sessions.delete(jar)
        runtime.origins.delete(jar)
        runtime.routes.delete(jar)
        runtime.vias.delete(jar)
      }
      runtime.taken.delete(spaceId)
      runtime.sizes.delete(spaceId)
      for (const k of runtime.spaceAnswers.keys()) if (k.startsWith(`${spaceId} `)) runtime.spaceAnswers.delete(k)
      for (const known of sessions) for (const item of known.items) item.cancel()
      rmSync(join(state.opts.downloadsDir, spaceId), { recursive: true, force: true })
      await Promise.all(sessions.flatMap(({ ses }) => [ses.clearStorageData(), ses.clearCache()]))
    },
    place: (raw, bounds) => {
      const w = state.opts.window()
      const after = (prefix: string) =>
        typeof raw === 'string' && raw.startsWith(prefix) ? raw.slice(prefix.length) : undefined
      const tools = after(DEVTOOLS)
      const panel = after(PANEL)
      const p = panel ? undefined : runtime.placeable(tools ?? raw)
      if (!p && !panel) return
      const at = bounds === null ? null : runtime.areaIn(w, bounds)
      if (at === undefined) return
      if (panel) return w && runtime.placePanel(panel, w, at)
      if (!p) return
      if (tools) return w && runtime.docks.place(tools, w, at)
      if (!w || !at) return runtime.detach(p)
      runtime.putPage(p, w, at)
    },
    capture: async (pageId) => {
      const id = typeof pageId === 'string' ? pageId : ''
      const wc = id.startsWith(DEVTOOLS)
        ? runtime.docks.view(id.slice(DEVTOOLS.length))
        : (id.startsWith(PANEL) ? runtime.panels.get(id.slice(PANEL.length)) : runtime.pages.get(id))?.view.webContents
      if (!wc || wc.isDestroyed()) return ''
      const image = await wc.capturePage().catch(() => undefined)
      return image && !image.isEmpty() ? `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}` : ''
    },
    insertText: async (pageId, text) => {
      const p = runtime.placeable(pageId)
      const wc = p?.placed ? p.view.webContents : undefined
      if (!wc || wc.isDestroyed() || typeof text !== 'string' || !text || text.length > DICTATION_MAX) return false
      return insertDictation(wc.mainFrame, text).catch(() => false)
    },
    passwords: runtime.passwords.act,
    extensions: runtime.ext.act,
    windowMade: runtime.ext.window,
    detachAll: () => {
      for (const p of runtime.pages.values()) runtime.detach(p)
      for (const d of runtime.panels.values()) runtime.unplacePanel(d)
      runtime.docks.unplaceAll()
    },
    tick: runtime.tick,
  }
}
