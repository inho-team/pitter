import { useEffect } from 'react'
import { usePitter, shownPane, type Pane, type TerminalTab, type PitterStore } from './store.js'

export function useViewing(store: PitterStore, hostId: string, sessionId: string | undefined, active: boolean) {
  useEffect(() => {
    if (!active || !sessionId) return
    let watching = false
    const send = (on: boolean) => {
      if (!on && !watching) return
      watching = on
      if (!store.get().disconnected) store.client.send({ v: 1, type: 'screen.viewing', hostId, sessionId, on })
    }
    const refresh = () => send(!document.hidden && document.hasFocus())
    const stop = () => send(false)
    refresh()
    const timer = setInterval(refresh, 15000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('blur', stop)
    window.addEventListener('pagehide', stop)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('blur', stop)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [store, hostId, sessionId, active])
}

export function usePaneViewing(store: PitterStore, pane: Pane, tab: TerminalTab | undefined, active: boolean) {
  const offline = usePitter(
    store,
    (s) =>
      s.disconnected ||
      s.hosts.some((h) => h.id === pane.hostId && h.state !== 'connected' && h.daemon?.state !== 'connected'),
  )
  useViewing(store, pane.hostId, pane.terminalId, active && !offline && (!tab?.zoomed || shownPane(tab) === pane))
  return offline
}
