import { useSyncExternalStore } from 'react'
import { saveHomeWorktrees, showHomeWorktrees } from './device-prefs'

const listeners = new Set<() => void>()
let visible = showHomeWorktrees()
const subscribe = (notify: () => void) => {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}

export const useHomeWorktrees = () => useSyncExternalStore(subscribe, () => visible)

export function setHomeWorktrees(next: boolean) {
  saveHomeWorktrees(next)
  visible = next
  for (const notify of listeners) notify()
}
