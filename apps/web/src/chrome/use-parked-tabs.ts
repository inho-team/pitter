import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PitterStore, Tab } from '../api/store.js'
import { paneKey } from '../terminal/pane-layout.js'
import { canPark, PARK_AFTER_MS, setParkedPanes } from '../terminal/parked-panes.js'

const CHECK_MS = 60_000
const NONE: ReadonlySet<string> = new Set()

/**
 * Tabs whose terminals are off the page because nobody has looked at them for a while. Showing a tab takes it out of the
 * set in the same render, and its terminals attach again and draw the server's snapshot.
 */
export function useParkedTabs(
  store: PitterStore,
  tabs: readonly Tab[],
  isVisible: (tab: Tab) => boolean,
): ReadonlySet<string> {
  const [parked, setParked] = useState(NONE)
  const hidden = tabs.filter((tab) => tab.kind === 'terminal' && !isVisible(tab))
  const kept = hidden.filter((tab) => parked.has(tab.id))
  if (kept.length !== parked.size) setParked(new Set(kept.map((tab) => tab.id)))

  /** Since when each hidden tab could have been parked. */
  const since = useRef(new Map<string, number>())
  const latest = useRef(hidden)
  // Runs before the terminals of a newly parked tab unmount, so they know to go on listening.
  useLayoutEffect(() => {
    latest.current = hidden
    for (const id of since.current.keys()) if (!hidden.some((tab) => tab.id === id)) since.current.delete(id)
    for (const { id } of hidden) if (!since.current.has(id)) since.current.set(id, performance.now())
    setParkedPanes(store, new Set(kept.flatMap((tab) => (tab.kind === 'terminal' ? tab.panes.map(paneKey) : []))))
  })
  useEffect(() => () => setParkedPanes(store, NONE), [store])

  useEffect(() => {
    const timer = setInterval(() => {
      const now = performance.now()
      const ready = latest.current.filter((tab) => {
        // One busy check starts the wait over, so a loop that returns to the shell between commands is not parked.
        if (tab.kind !== 'terminal') return false
        if (canPark(store, tab)) return now - since.current.get(tab.id)! >= PARK_AFTER_MS
        since.current.set(tab.id, now)
        return false
      })
      if (ready.length) setParked((prev) => new Set([...prev, ...ready.map((tab) => tab.id)]))
    }, CHECK_MS)
    return () => clearInterval(timer)
  }, [store])
  return parked
}
