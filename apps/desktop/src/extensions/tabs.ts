import type { ExtensionHost } from './types.js'
import { permits, type Profile, type Entry } from './model.js'

export function tabList(host: ExtensionHost) {
  const sleeping = new Map<string, number>()
  let next = -1
  let active = ''
  function all(p: Profile, e: Entry) {
    const pages = host.pages().filter((page) => page.contents.session === p.ses)
    return host
      .tabs()
      .filter((t) => t.profile === p.id)
      .map((t, index) => {
        const wc = pages.find((page) => page.id === t.id)?.contents
        if (!wc && !sleeping.has(t.id)) sleeping.set(t.id, next--)
        const url = wc?.getURL() || t.url
        const data = e.info.permissions.includes('tabs') || permits(e.manifest, url) ? { url, title: t.title } : {}
        return {
          page: t.id,
          tab: {
            id: wc?.id ?? sleeping.get(t.id)!,
            index,
            active: t.id === active,
            discarded: !wc,
            windowId: host.window()?.id,
            ...data,
          },
        }
      })
  }
  function invoke(p: Profile, e: Entry, method: string, value: unknown) {
    const tabs = all(p, e)
    if (method === 'tabs.query') {
      const filter = value as { active?: boolean; discarded?: boolean } | undefined
      return tabs
        .map((t) => t.tab)
        .filter(
          (t) =>
            (filter?.active === undefined || filter.active === t.active) &&
            (filter?.discarded === undefined || filter.discarded === t.discarded),
        )
    }
    if (method === 'tabs.create') {
      const opts = value as { url?: string; active?: boolean }
      const url = opts.url && /^https?:\/\//.test(opts.url) ? opts.url : 'about:blank'
      const selected = opts.active !== false
      const page = host.openTab({ profile: p.id, url, active: selected })
      return {
        id:
          host.pages().find((a) => a.id === page && a.contents.session === p.ses)?.contents.id ??
          sleeping.get(page) ??
          next--,
        url,
        active: selected,
      }
    }
    if (method === 'tabs.remove') {
      for (const t of tabs) if ([value].flat().includes(t.tab.id)) host.closeTab(t.page)
      return
    }
    if (method === 'tabs.get') return tabs.find((t) => t.tab.id === value)?.tab
    throw new Error('Unknown action')
  }
  return {
    all,
    invoke,
    activate: (page: string) => {
      active = page
    },
    closed: (page: string) => sleeping.delete(page),
  }
}
export type Tabs = ReturnType<typeof tabList>
