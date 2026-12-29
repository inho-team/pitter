import { useLayoutEffect, useRef, useState } from 'react'
import type { PitterStore, WorktreeRef } from '../../api/store.js'

// A tab may update the panels' selection. Only a deliberate choice sets the launch location.
export function useLaunchSpace(store: PitterStore, advanced: boolean) {
  const [choice, setChoice] = useState<WorktreeRef>()
  const current = useRef<WorktreeRef | undefined>(undefined)
  function connected(ref: WorktreeRef) {
    const s = store.get()
    return (
      !s.disconnected && s.hosts.some((h) => h.id === ref.hostId && h.state === 'connected') && store.hasWorktree(ref)
    )
  }
  const local = choice && store.get().hosts.some((h) => h.id === choice.hostId && h.localChat)
  const launchSpace = (advanced || local) && choice && connected(choice) ? choice : undefined
  useLayoutEffect(() => {
    current.current = launchSpace
    return () => {
      current.current = undefined
    }
  }, [launchSpace])
  function chooseLaunchSpace({ hostId, worktreeId }: WorktreeRef) {
    const ref = { hostId, worktreeId }
    setChoice(ref)
    store.selectWorktree(ref)
  }
  function launchTarget() {
    const ref = current.current
    return ref && connected(ref) ? ref : undefined
  }
  return { launchSpace, chooseLaunchSpace, launchTarget }
}
