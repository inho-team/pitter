import { useEffect, useSyncExternalStore } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'

export const toolLabels = {
  db: 'rail.db',
  sftp: 'rail.sftp',
  ssh: 'rail.ssh',
  drive: 'rail.drive',
  work: 'work.title',
} as const
export type RailTool = keyof typeof toolLabels
export const railTools = Object.keys(toolLabels) as RailTool[]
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
