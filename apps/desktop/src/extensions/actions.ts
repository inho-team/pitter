import { BrowserWindow, type Session, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import type { ExtensionBar, ExtensionMenu, ExtensionPanel, ExtensionButton } from '@pitter/protocol'
import { localUrl, type Profile, type Entry } from './model.js'
import type { ExtensionHost, EngineAct } from './types.js'
import type { Tabs } from './tabs.js'

const channel = 'pitter:extension'
export async function send(p: Profile, e: Entry, event: string, ...args: unknown[]) {
  const worker = await p.ses.serviceWorkers.startWorkerForScope(localUrl(e.info.id, '/'))
  if (e.info.enabled && !worker.isDestroyed()) worker.send(channel, event, ...args)
}
export function button(p: Profile, e: Entry, tab: number, host: ExtensionHost) {
  const { id, name, iconDataUrl, source, hasOptionsPage } = e.info
  const action = e.manifest.action
  const { popup, ...fields } = { ...e.buttons.get(0), ...e.buttons.get(tab) }
  return {
    extensionId: id,
    name,
    title: action?.default_title || name,
    iconDataUrl,
    source,
    hasOptionsPage,
    pinned: host.ids('pinned', p.id).includes(id),
    hasPopup: !!(popup ?? action?.default_popup),
    badgeText: '',
    badgeBackgroundColor: null,
    badgeTextColor: null,
    enabled: true,
    ...fields,
  }
}
export function actions(host: ExtensionHost, tabs: Tabs, bySession: (s: Session) => Profile | undefined) {
  const panels = new Map<string, { panel: ExtensionPanel; p: Profile; url: string }>()
  let popup: { win: BrowserWindow; p: Profile; id: string; page: string } | undefined
  const menus = new Map<string, { p: Profile; page: string; menu: ExtensionMenu }>()
  const tell = () => {
    const list = [...panels.values()].map((x) => x.panel)
    host.panels([...panels.keys()])
    host.window()?.webContents.send('browserExtensions:sidePanelsChanged', list)
    return list
  }
  const close = (test: (p: Profile, page: string, id: string) => boolean) => {
    if (popup && test(popup.p, popup.page, popup.id)) popup.win.destroy()
    for (const [id, x] of panels) if (test(x.p, x.panel.workspaceId, x.panel.extensionId)) panels.delete(id)
    for (const [token, x] of menus) if (x.menu.groups.some((g) => test(x.p, x.page, g.extensionId))) menus.delete(token)
    tell()
  }
  function openSide(p: Profile, e: Entry, page: string) {
    const path = e.manifest.side_panel?.default_path
    if (!path || !e.info.permissions.includes('sidePanel')) return false
    const url = localUrl(e.info.id, path)
    close((_, target) => target === page)
    const id = randomUUID()
    panels.set(id, {
      p,
      url,
      panel: { id, workspaceId: page, extensionId: e.info.id, name: e.info.name, iconDataUrl: e.info.iconDataUrl },
    })
    tell()
    return true
  }
  function panel(id: string, make: (partition: string) => WebContents) {
    const target = panels.get(id)
    if (!target) return
    const wc = make(target.p.partition)
    if (wc.session !== target.p.ses) return
    const detach = host.panelKeys(wc, () => target.panel.workspaceId)
    wc.once('destroyed', detach)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    void wc.loadURL(target.url).catch(() => close((_, page) => page === target.panel.workspaceId))
    return wc
  }
  const locate = (page: string) => {
    const wc = host.pages().find((x) => x.id === page)?.contents
    const p = wc && bySession(wc.session)
    if (wc && p) return { wc, p }
  }
  function bar(page: string): ExtensionBar | null {
    const target = locate(page)
    if (!target) return null
    const { p, wc } = target
    return {
      profileId: p.id,
      actions: [...p.entries.values()].filter((e) => e.info.enabled).map((e) => button(p, e, wc.id, host)),
    }
  }
  async function press(a: Extract<EngineAct, { do: 'press' }>) {
    const target = locate(a.page)
    if (!target) return false
    const { p, wc } = target
    const e = p.entries.get(a.id)
    if (!e?.info.enabled || !button(p, e, wc.id, host).enabled) return false
    const again = popup?.id === a.id && popup.page === a.page
    popup?.win.destroy()
    if (again) return true
    if (e.side && !a.popupOnly) return openSide(p, e, a.page)
    const path = e.buttons.get(wc.id)?.popup ?? e.buttons.get(0)?.popup ?? e.manifest.action?.default_popup
    if (!path) {
      await send(p, e, 'action', tabs.all(p, e).find((x) => x.page === a.page)?.tab)
      return true
    }
    return openPopup(p, a, path)
  }
  async function openPopup(p: Profile, a: Extract<EngineAct, { do: 'press' }>, path: string) {
    const url = localUrl(a.id, path)
    const parent = host.window()
    const bounds = parent?.getContentBounds()
    const win = new BrowserWindow({
      parent,
      show: false,
      frame: false,
      width: 360,
      height: 420,
      x: Math.round((bounds?.x ?? 0) + a.anchor.x + a.anchor.width - 360),
      y: Math.round((bounds?.y ?? 0) + a.anchor.y + a.anchor.height),
      webPreferences: { session: p.ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
    })
    popup = { win, p, id: a.id, page: a.page }
    win.once('closed', () => {
      if (popup?.win === win) popup = undefined
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    try {
      await win.loadURL(url)
    } catch {
      if (!win.isDestroyed()) win.destroy()
      return false
    }
    if (!win.isDestroyed() && !host.quiet) {
      win.show()
      win.once('blur', () => win.destroy())
    }
    return true
  }
  function menu(p: Profile, page: string, id?: string): ExtensionMenu | null {
    if (page && locate(page)?.p !== p) return null
    const groups = [...p.entries.values()].flatMap((e) => {
      if (!e.info.enabled || (id && id !== e.info.id)) return []
      const items = [...e.menus.values()].filter(
        (i) => i.contexts.includes(id ? 'action' : 'page') || i.contexts.includes('all'),
      )
      return items.length ? [{ extensionId: e.info.id, items }] : []
    })
    if (!groups.length) return null
    const menu = { token: randomUUID(), groups }
    if (menus.size >= 32) menus.delete(menus.keys().next().value!)
    menus.set(menu.token, { p, page, menu })
    return menu
  }
  function menuClick(c: { token: string; extensionId: string; key: string }) {
    const record = menus.get(c.token)
    menus.delete(c.token)
    if (!record) return false
    const { p, page, menu } = record
    const e = p.entries.get(c.extensionId)
    if (
      !e?.info.enabled ||
      !menu.groups.some((g) => g.extensionId === c.extensionId && g.items.some((i) => i.key === c.key && i.enabled))
    )
      return false
    const tab = tabs.all(p, e).find((x) => x.page === page)?.tab
    void send(p, e, 'menu', { menuItemId: c.key, pageUrl: tab?.url }, tab).catch(() => {})
    return true
  }
  function pageMenu(wc: WebContents) {
    const p = bySession(wc.session)
    const page = host.pages().find((x) => x.contents === wc)
    return p && page ? menu(p, page.id) : null
  }
  return { close, openSide, bar, press, menu, pageMenu, menuClick, panel, panels, tell }
}
export type Actions = ReturnType<typeof actions>
export function updateButton(e: Entry, id: number, method: string, value: Record<string, string>) {
  const fields: Partial<ExtensionButton> & { popup?: string } = { ...e.buttons.get(id) }
  switch (method) {
    case 'action.setTitle':
      fields.title = value.title
      break
    case 'action.setPopup':
      fields.popup = value.popup
      break
    case 'action.setBadgeText':
      fields.badgeText = value.text
      break
    case 'action.setBadgeBackgroundColor':
      fields.badgeBackgroundColor = value.color
      break
    case 'action.setBadgeTextColor':
      fields.badgeTextColor = value.color
      break
    case 'action.enable':
    case 'action.disable':
      fields.enabled = method === 'action.enable'
      break
    default:
      throw new Error('Unknown action')
  }
  e.buttons.set(id, fields)
}
