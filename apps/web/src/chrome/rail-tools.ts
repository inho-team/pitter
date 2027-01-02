import { useEffect, useSyncExternalStore } from 'react'
import { usePitter, type PitterStore, type ViewName } from '../api/store.js'
import { VIEWS } from '../views/view-look.js'
import { DatabaseIcon, FolderIcon, ServerIcon, TerminalIcon } from '../theme/icons.js'

/** Tools that open in the left sidebar. */
const panels = {
  db: { title: 'rail.db', Icon: DatabaseIcon },
  sftp: { title: 'rail.sftp', Icon: FolderIcon },
  ssh: { title: 'rail.ssh', Icon: TerminalIcon },
  drive: { title: 'rail.drive', Icon: ServerIcon },
} as const
/** Tools that open their own tab. */
const views = {
  work: VIEWS.work,
  trading: VIEWS.trading,
  videos: VIEWS.videos,
  studio: VIEWS.studio,
  calendar: VIEWS.calendar,
  mail: VIEWS.mail,
  knowledge: VIEWS.knowledge,
} as const satisfies Partial<Record<ViewName, unknown>>
/** Optional rail tools, in the order the rail, the add menu and the settings show them. */
export const toolLooks = { ...panels, ...views }
export type RailPanel = keyof typeof panels
export type RailView = keyof typeof views
export type RailTool = RailPanel | RailView
export const railTools = Object.keys(toolLooks) as RailTool[]
export const isRailView = (id: RailTool): id is RailView => id in views
const key = 'pitter.rail.tools.v1'
function read() {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function subscribe(fn: () => void) {
  window.addEventListener(key, fn)
  window.addEventListener('storage', fn)
  return () => {
    window.removeEventListener(key, fn)
    window.removeEventListener('storage', fn)
  }
}
function save(value: Partial<Record<RailTool, boolean>>) {
  localStorage.setItem(key, JSON.stringify(value))
  window.dispatchEvent(new Event(key))
}
function parse(raw: string | null): Partial<Record<RailTool, boolean>> {
  try {
    const data = JSON.parse(raw ?? '{}')
    return Object.fromEntries(railTools.filter((id) => typeof data?.[id] === 'boolean').map((id) => [id, data[id]]))
  } catch {
    return {}
  }
}
export function useRailTools() {
  const prefs = parse(useSyncExternalStore(subscribe, read))
  return {
    enabled: railTools.filter((id) => prefs[id]),
    toggle: (id: RailTool, on: boolean) => save({ ...parse(read()), [id]: on }),
  }
}
export function useRailMigration(store: PitterStore) {
  const ssh = usePitter(store, (s) => s.ssh)

  useEffect(() => {
    if (!ssh.loaded) return
    const next = parse(read())
    if (next.ssh !== undefined && next.sftp !== undefined) return
    next.ssh ??= !!ssh.connections.length
    next.sftp ??= !!ssh.connections.length
    try {
      save(next)
    } catch {
      /* Storage may be unavailable. */
    }
  }, [ssh.loaded, ssh.connections.length])
  useEffect(() => {
    if (parse(read()).db !== undefined) return
    let live = true
    void store.client.database
      .list()
      .then((rows) => {
        if (!live) return
        const next = parse(read())
        if (next.db === undefined) save({ ...next, db: !!rows.length })
      })
      .catch(() => {
        /* Retry migration on the next launch. */
      })
    return () => {
      live = false
    }
  }, [store])
}
