import { useEffect, useState } from 'react'
import { createHttpClient } from '../api/client.js'
import { createPitterStore, usePitter } from '../api/store.js'
import { ScenePane } from '../scene/ScenePane.js'
import { Videos } from '../video/Videos.js'
import { Studio } from './Studio.js'

// Run only Studio's clients. The embedded session cannot start the workspace or its socket.
export function Standalone() {
  const [store] = useState(() => {
    const store = createPitterStore(createHttpClient(location.origin, '', { httpOnly: true }))
    store.openView('studio', 'Studio')
    return store
  })
  const [visible, setVisible] = useState(!document.hidden)
  useEffect(() => {
    const change = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [])
  useEffect(() => {
    if (!visible) return
    let stopped = false,
      timer: number
    async function sync() {
      try {
        await store.refreshStudio()
      } catch (e) {
        if (!stopped) store.notify(e)
      }
      if (!stopped) timer = window.setTimeout(sync, 2500)
    }
    void sync()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [store, visible])
  const current = usePitter(store, (s) => s.tabs.find((t) => t.id === s.activeTabId))
  const studio = usePitter(store, (s) => s.tabs.find((t) => t.kind === 'view' && t.view === 'studio'))
  const main = current === studio
  return (
    <main className="kr" data-layout="mobile" style={{ display: 'flex', flexDirection: 'column', height: '100dvh' }}>
      {!main && (
        <button
          style={{ minHeight: 42, color: 'var(--accent)', background: 'var(--panel)' }}
          onClick={() => store.openView('studio', 'Studio')}
        >
          ← Studio
        </button>
      )}
      <div style={{ display: main ? 'flex' : 'none', flex: 1, minHeight: 0 }}>
        <Studio store={store} active={visible && main} pick={studio?.kind === 'view' ? studio.pick : undefined} />
      </div>
      {current?.kind === 'scene' && <ScenePane store={store} tab={current} active={visible} />}
      {current?.kind === 'view' && current.view === 'videos' && (
        <Videos store={store} active={visible} pick={current.pick} />
      )}
    </main>
  )
}
