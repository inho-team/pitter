import { createContext, useContext, useSyncExternalStore } from 'react'

// Remembers which tool lines and thoughts are open outside the rows that draw them.
// A row is unmounted when it leaves the virtual list, gains a turn summary or belongs to a pane that is drawn again.

/** Keeps a long session from growing without end. The line opened longest ago is forgotten first. */
export const MAX_OPEN = 512

const open = new Set<string>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function toggle(key: string) {
  if (!open.delete(key)) open.add(key)
  if (open.size > MAX_OPEN) open.delete(open.values().next().value!)
  for (const listener of listeners) listener()
}

/** The pane and chat the rows belong to, so equal item ids in another chat or pane stay independent. */
export const DisclosureScope = createContext('')

/** Whether one part of a conversation item is open, and how to open or close it. */
export function useDisclosure(itemId: string, part: 'run' | 'tool' | 'thought') {
  const key = JSON.stringify([useContext(DisclosureScope), part, itemId])
  const isOpen = useSyncExternalStore(subscribe, () => open.has(key))
  return [isOpen, () => toggle(key)] as const
}
