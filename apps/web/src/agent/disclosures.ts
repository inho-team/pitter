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

function change(close: string[], add: string[]) {
  for (const key of close) open.delete(key)
  for (const key of add) open.add(key)
  while (open.size > MAX_OPEN) open.delete(open.values().next().value!)
  for (const listener of listeners) listener()
}

/** The pane and chat the rows belong to, so equal item ids in another chat or pane stay independent. */
export const DisclosureScope = createContext('')

const keyOf = (scope: string, part: 'run' | 'tool' | 'thought', itemId: string) => JSON.stringify([scope, part, itemId])

/**
 * Whether a tool or thought is open, and how to open or close it.
 * One opened on its own line also opens the group it may join later, so it is not hidden while being read.
 */
export function useDisclosure(itemId: string, part: 'tool' | 'thought', grouped: boolean) {
  const scope = useContext(DisclosureScope)
  const key = keyOf(scope, part, itemId)
  const isOpen = useSyncExternalStore(subscribe, () => open.has(key))
  const keys = grouped ? [key] : [key, keyOf(scope, 'run', itemId)]
  return [isOpen, () => change(keys, isOpen ? [] : keys)] as const
}

/** The same for a group. Any item can hold it open, because older history can put another item first. */
export function useGroupDisclosure(items: { id: string }[]) {
  const scope = useContext(DisclosureScope)
  const keys = items.map((item) => keyOf(scope, 'run', item.id))
  const isOpen = useSyncExternalStore(subscribe, () => keys.some((key) => open.has(key)))
  return [isOpen, () => change(keys, isOpen ? [] : keys.slice(0, 1))] as const
}
