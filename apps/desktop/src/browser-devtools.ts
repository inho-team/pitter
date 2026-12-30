// Pitter tools lifecycle. Earlier Orca port (MIT) documented in packages/core-runtime/PORTS.md.
import { WebContentsView, type BrowserWindow, type WebContents } from 'electron'

type Placement = { window: BrowserWindow; bounds: Electron.Rectangle }
type Target = 'dock' | 'window' | 'closed'
type Hooks = { changed: (id: string, open: boolean) => void; key: (id: string, input: Electron.Input) => boolean }

class Tools {
  view?: WebContentsView
  private layout?: Placement
  private target: Target = 'closed'
  private releasing?: ReturnType<typeof Promise.withResolvers<void>>
  private timeout?: NodeJS.Timeout
  private crashed = false

  constructor(
    readonly page: WebContents,
    private hooks: Hooks,
    private id: string,
    private removed: () => void,
  ) {
    page.once('destroyed', this.destroy)
    page.on('render-process-gone', this.crash)
    page.on('dom-ready', this.loaded)
  }

  private destroy = () => {
    this.target = 'closed'
    this.closed()
  }
  private crash = () => {
    if (!this.view) return
    this.crashed = true
    this.release()
  }
  private loaded = () => {
    if (!this.crashed) return
    this.crashed = false
    if (!this.releasing) this.launch()
  }
  private attach() {
    if (!this.view || !this.layout || this.layout.window.isDestroyed()) return
    this.layout.window.contentView.addChildView(this.view)
    this.view.setBounds(this.layout.bounds)
  }
  private hide() {
    if (this.layout && !this.layout.window.isDestroyed() && this.view)
      this.layout.window.contentView.removeChildView(this.view)
  }
  place(layout?: Placement) {
    if (layout && this.layout?.window === layout.window && this.view) {
      this.layout = layout
      this.view.setBounds(layout.bounds)
      return
    }
    this.hide()
    this.layout = layout
    this.attach()
  }
  private launch() {
    if (this.page.isDestroyed()) return this.destroy()
    this.page.once('devtools-closed', this.closed)
    if (this.target === 'window') {
      this.page.openDevTools({ mode: 'detach' })
      return
    }
    const panel = new WebContentsView({
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    this.view = panel
    panel.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }))
    panel.webContents.on('before-input-event', (event, key) => {
      if (this.hooks.key(this.id, key)) event.preventDefault()
    })
    this.page.setDevToolsWebContents(panel.webContents)
    this.page.openDevTools()
    this.attach()
    this.hooks.changed(this.id, true)
  }
  private discard(alreadyClosing: boolean) {
    if (!this.view) return
    this.hide()
    const wc = this.view.webContents
    this.view = undefined
    if (!alreadyClosing && !wc.isDestroyed()) wc.close()
  }
  // A replacement must wait for Electron to acknowledge detachment.
  private closed = () => {
    const waiting = this.releasing
    clearTimeout(this.timeout)
    this.releasing = undefined
    this.page.off('devtools-closed', this.closed)
    const reopen = waiting && this.target !== 'closed' && !this.page.isDestroyed()
    const dock = !!this.view
    this.discard(!!waiting && !this.page.isDestroyed())
    if (dock && (!reopen || this.target !== 'dock')) this.hooks.changed(this.id, false)
    if (!reopen) {
      this.page.off('destroyed', this.destroy)
      this.page.off('render-process-gone', this.crash)
      this.page.off('dom-ready', this.loaded)
      this.removed()
    } else if (!this.crashed) this.launch()
    waiting?.resolve()
  }
  private release() {
    if (this.releasing) return this.releasing.promise
    const wait = Promise.withResolvers<void>()
    this.releasing = wait
    this.timeout = setTimeout(this.destroy, 3000)
    if (this.page.isDestroyed()) this.destroy()
    else if (this.view) {
      const wc = this.view.webContents
      if (!wc.isDestroyed()) wc.close()
    } else this.page.closeDevTools()
    return wait.promise
  }
  async switchTo(next: Target) {
    const previous = this.target
    this.target = next
    if (this.releasing) return this.releasing.promise
    if (previous === next) return
    if (this.crashed && !this.view) {
      this.destroy()
      return
    }
    if (previous === 'closed') this.launch()
    else await this.release()
  }
}
export function createDevToolsDocks(hooks: Hooks) {
  const pages = new Map<string, Tools>()
  const set = async (id: string, page: WebContents, target: Target) => {
    let tools = pages.get(id)
    if (tools && tools.page !== page) {
      if (target === 'closed') return
      await tools.switchTo('closed')
      tools = pages.get(id)
      if (tools && tools.page !== page) return
    }
    if (!tools) {
      if (target === 'closed' || page.isDestroyed()) return
      tools = new Tools(page, hooks, id, () => pages.delete(id))
      pages.set(id, tools)
    }
    await tools.switchTo(target)
  }
  return {
    isOpen: (id: string, page: WebContents) => pages.get(id)?.page === page,
    open: (id: string, page: WebContents) => set(id, page, 'dock'),
    detach: (id: string, page: WebContents) => set(id, page, 'window'),
    close: (id: string, page: WebContents) => set(id, page, 'closed'),
    drop: async (id: string) => pages.get(id)?.switchTo('closed'),
    view: (id: string) => pages.get(id)?.view?.webContents,
    place: (id: string, window: BrowserWindow, bounds: Electron.Rectangle | null) =>
      pages.get(id)?.place(bounds ? { window, bounds } : undefined),
    unplaceAll: () => pages.forEach((tools) => tools.place()),
  }
}
