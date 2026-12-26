import type { PitterStore } from '../api/store.js'

/** ⌘R: when a browser tab is being viewed, reloads only that page. Agent spaces are view-only and stay as they are. Reloading the Pitter screen would lose the open tabs. */
export function reloadActive(store: PitterStore, reloadApp: () => void): void {
  const { tabs, activeTabId, browserPages } = store.get()
  const tab = tabs.find((t) => t.id === activeTabId)
  if (tab?.kind === 'space') return
  if (tab?.kind !== 'browser') return reloadApp()
  const page = browserPages[tab.pageId]
  if (!page || (page.url === 'about:blank' && !page.openerId)) return
  const { browser } = store.client
  void (page.error ? browser.navigate(page.id, page.url) : browser.reload(page.id)).catch(store.notify)
}
