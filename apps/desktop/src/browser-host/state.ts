import { pageKey, type BrowserDownload } from '@pitter/protocol'
import { type DownloadItem, type Session } from 'electron'
import { createDevToolsDocks } from '../browser-devtools.js'
import { type Page, PROGRESS_MS, type HostState } from './contracts.js'

export function createState(state: HostState) {
  const pages = new Map<string, Page>()
  /** Agent spaces the user took over to control on this Mac. Remote control is not included. */
  const taken = new Set<string>()
  /** My pages lent to the phone, and whether they were muted before. */
  const lent = new Map<string, boolean>()
  /** Pages kept in the transparent window: agent pages and my lent pages. */
  const staged = (p: Page) => p.owner === 'agent' || lent.has(p.id)
  /** Size matched to a remote screen or a UI check. One per space or page. BROWSER_AGENT_SIZE if absent. */
  const sizes = new Map<string, { width: number; height: number }>()
  const byUser = (p: Page) => p.owner === 'user' || taken.has(p.spaceId)
  /** Origins ever opened, per space. Used when moving localStorage. */
  const origins = new Map<string, Set<string>>()
  const visited = (spaceId: string) => {
    let all = origins.get(spaceId)
    if (!all) origins.set(spaceId, (all = new Set()))
    return all
  }
  /** Back and forward history of tabs unloaded from memory. Restored when viewed again. */
  const naps = new Map<string, { index: number; entries: Electron.NavigationEntry[] }>()
  const docks = createDevToolsDocks({
    changed: (pageId, open) => pages.has(pageId) && state.events?.state(pageId, { devtools: open }),
    key: (pageId, k) => {
      if (k.type !== 'keyDown' || pageKey(k, process.platform === 'darwin') !== 'devtools') return false
      void docks.drop(pageId)
      return true
    },
  })
  const sessions = new Map<string, { ses: Session; items: Set<DownloadItem> }>()
  /** Files downloaded in my tabs. Oldest first. */
  const downloads = new Map<string, { view: BrowserDownload; item: DownloadItem; path: string }>()
  let progress: NodeJS.Timeout | undefined
  const tellDownloads = (now = true) => {
    if (!now) return void (progress ??= setTimeout(tellDownloads, PROGRESS_MS))
    clearTimeout(progress)
    progress = undefined
    state.events?.downloads([...downloads.values()].map((d) => ({ ...d.view })))
  }
  return {
    pages,
    taken,
    lent,
    staged,
    sizes,
    byUser,
    origins,
    visited,
    naps,
    docks,
    sessions,
    downloads,
    tellDownloads,
  }
}
