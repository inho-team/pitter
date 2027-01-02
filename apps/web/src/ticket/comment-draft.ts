import { useSyncExternalStore } from 'react'

const all = new WeakMap<object, Map<string, string>>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/**
 * The comment being written on a ticket. Opening a diff, a run or a chat from the ticket closes it, so the text is kept
 * per ticket until it is sent. Every open view of the ticket shows the same text, including one opened while a comment
 * is still being sent. Gone when the app (owner) closes.
 */
export function useCommentDraft(owner: object, ticketId: string) {
  const read = () => all.get(owner)?.get(ticketId) ?? ''
  const write = (text: string) => {
    if (!all.has(owner)) all.set(owner, new Map())
    all.get(owner)!.set(ticketId, text)
    for (const listener of listeners) listener()
  }
  /** Brings back a comment that could not be sent, above anything written since. */
  const restore = (failed: string) => write([failed, read()].filter(Boolean).join('\n\n'))
  return { text: useSyncExternalStore(subscribe, read), write, restore }
}
