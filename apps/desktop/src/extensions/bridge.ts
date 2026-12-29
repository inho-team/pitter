import { syncStorage } from './migration.js'
import { cookies } from './cookies.js'
import { ipcMain, type Session } from 'electron'
import { join } from 'node:path'
import type { Entry, Profile } from './model.js'
import type { ExtensionHost } from './types.js'
import type { Tabs } from './tabs.js'
import { updateButton, type Actions } from './actions.js'

const channel = 'pitter:extension'
function editMenu(e: Entry, method: string, args: unknown[]) {
  if (!e.info.permissions.includes('contextMenus')) throw new Error('Permission denied')
  const item = (method === 'menu.update' ? args[1] : args[0]) as {
    id: string
    title: string
    contexts?: string[]
    enabled?: boolean
  }
  if (method === 'menu.removeAll') return e.menus.clear()
  if (method === 'menu.remove') return e.menus.delete(String(args[0]))
  const key = String(method === 'menu.update' ? args[0] : item.id)
  const old = e.menus.get(key)
  e.menus.set(key, {
    key,
    title: item.title ?? old?.title ?? '',
    enabled: item.enabled ?? true,
    contexts: item.contexts ?? old?.contexts ?? ['page'],
    type: 'normal',
    checked: false,
    children: [],
  })
}
export function bridge(
  host: ExtensionHost,
  tabs: Tabs,
  ui: Actions,
  bySession: (s: Session) => Profile | undefined,
  save: (profile: Profile) => void,
) {
  function invoke(ses: Session, from: string, method: string, args: unknown[]) {
    const p = bySession(ses)
    const url = URL.parse(from)
    const e = url?.protocol === 'chrome-extension:' && p?.entries.get(url.hostname)
    if (!p || !e || !e.info.enabled || !Array.isArray(args)) throw new Error('Permission denied')
    const value = args[0]
    if (method.startsWith('sync.')) return syncStorage(p, e, method, value)
    if (method.startsWith('tabs.')) return tabs.invoke(p, e, method, value)
    if (method.startsWith('menu.')) {
      const result = editMenu(e, method, args)
      save(p)
      return result
    }
    const data = (value ?? {}) as Record<string, string>
    if (method.startsWith('cookies.')) return cookies(p, e, method, data)
    return action(p, e, method, value, data)
  }
  function action(p: Profile, e: Entry, method: string, value: unknown, data: Record<string, string>) {
    const tabId = typeof value === 'number' ? value : Number(data.tabId ?? 0)
    const page = tabs.all(p, e).find((t) => (tabId ? t.tab.id === tabId : t.tab.active))?.page
    if (method === 'action.openPopup' && page)
      return host
        .window()
        ?.webContents.send('browserExtensions:popupRequested', { browserPageId: page, extensionId: e.info.id })
    if (method.startsWith('action.')) {
      updateButton(e, tabId, method, data)
      return host.window()?.webContents.send('browserExtensions:toolbarChanged', { profileId: p.id })
    }
    return sidePanel(p, e, page, method, data)
  }
  function sidePanel(p: Profile, e: Entry, page: string | undefined, method: string, data: Record<string, string>) {
    if (!e.info.permissions.includes('sidePanel')) throw new Error('Permission denied')
    if (method === 'sidePanel.setPanelBehavior') {
      e.side = !!data.openPanelOnActionClick
      save(p)
    } else if (method === 'sidePanel.open' && page) ui.openSide(p, e, page)
    else if (method === 'sidePanel.close' && page)
      ui.close((profile, target, id) => profile === p && target === page && id === e.info.id)
    else throw new Error('Unknown action')
  }
  const start = () =>
    ipcMain.handle(channel, (event, method, args) =>
      invoke(event.sender.session, event.senderFrame?.url ?? '', method, args),
    )
  function attach(ses: Session) {
    const ids = (['service-worker', 'frame'] as const).map((type) =>
      ses.registerPreloadScript({
        type,
        matches: ['chrome-extension://*/*'],
        filePath: join(host.files, 'extension-preload.js'),
      }),
    )
    const listen = ({ runningStatus, versionId }: Electron.ServiceWorkersRunningStatusChangedEventParams) => {
      const worker = ses.serviceWorkers.getWorkerFromVersionID(versionId)
      if (!worker?.scope.startsWith('chrome-extension://')) return
      if (runningStatus === 'running') {
        const entry = bySession(ses)?.entries.get(new URL(worker.scope).hostname)
        if (entry?.installing) {
          entry.installing = false
          worker.send(channel, 'installed', { reason: 'install' })
        }
        return
      }
      if (runningStatus !== 'starting') return
      worker.ipc.handle(channel, (_, method, args) => invoke(ses, worker.scope, method, args))
    }
    ses.serviceWorkers.on('running-status-changed', listen)
    return () => {
      ses.serviceWorkers.off('running-status-changed', listen)
      for (const id of ids) ses.unregisterPreloadScript(id)
    }
  }
  return { start, attach, close: () => ipcMain.removeHandler(channel) }
}
