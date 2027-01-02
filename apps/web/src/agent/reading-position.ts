import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { Stick } from './use-stick.js'
import type { Navigation } from './VirtualRows.js'

/** Where the reader was: the first message in view and its distance from the top edge. `top` is the plain scroll position. */
export type Reading = { top: number; row?: { id: string; offset: number } }

const messages = (view: HTMLElement) => Array.from(view.querySelectorAll<HTMLElement>('[data-message-id]'))

/** Measures the position being read. `null` means the end of the chat, and `undefined` a chat that cannot be measured. */
export function measureReading(view: HTMLElement | null): Reading | null | undefined {
  // Positions cannot be measured in a hidden tab.
  if (!view?.clientHeight) return undefined
  const top = view.scrollTop
  if (view.scrollHeight - view.clientHeight - top <= 4) return null
  // Keeps only the ID and position instead of the text, so the same message lands at the same height even if earlier history changes.
  const edge = view.getBoundingClientRect().top
  const item = messages(view).find((node) => node.getBoundingClientRect().bottom > edge)
  const id = item?.dataset.messageId
  return { top, ...(item && id ? { row: { id, offset: item.getBoundingClientRect().top - edge } } : {}) }
}

const messageOf = (view: HTMLElement, id: string) => messages(view).find((node) => node.dataset.messageId === id)

/** The scroll position that shows the message where it was, or `undefined` when the chat no longer has it. */
function readingTop(view: HTMLElement, row: NonNullable<Reading['row']>, navigation: Navigation | null) {
  const item = messageOf(view, row.id)
  const start = item
    ? item.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop
    : navigation?.offsetOf(row.id)
  return start === undefined ? undefined : start - row.offset
}

/** Frames to wait for the virtual list to draw the message. */
const DRAW_FRAMES = 5

/** Shows the message where it was. Returns false when the chat no longer has it. */
export function showReading(
  scroller: RefObject<HTMLElement | null>,
  navigation: RefObject<Navigation | null>,
  { row }: Reading,
  restore: Stick['restore'],
) {
  const view = scroller.current
  if (!view || !row) return false
  const top = readingTop(view, row, navigation.current)
  if (top === undefined) return false
  restore(top)
  // Until the message is drawn, the virtual list only estimates how tall the rows above it are.
  let frames = navigation.current ? DRAW_FRAMES : 0
  const correct = () => {
    if (!frames-- || scroller.current !== view || !view.clientHeight) return
    if (messageOf(view, row.id)) frames = 0
    const next = readingTop(view, row, navigation.current)
    if (next !== undefined && Math.abs(next - view.scrollTop) >= 1) restore(next)
    if (frames) requestAnimationFrame(correct)
  }
  if (frames) requestAnimationFrame(correct)
  return true
}

/** Chats read above the end, by pane and chat. The one scrolled longest ago is forgotten first. */
export const MAX_READINGS = 100
const readings = new Map<string, Reading>()

export function saveReading(key: string, reading: Reading | null) {
  readings.delete(key)
  if (reading) readings.set(key, reading)
  if (readings.size > MAX_READINGS) readings.delete(readings.keys().next().value!)
}
export const savedReading = (key: string) => readings.get(key)

/** Returns to the message being read when a pane is drawn again. A pane left at the end follows new messages. */
export function useReadingPosition(
  key: string,
  ready: boolean,
  scroller: RefObject<HTMLElement | null>,
  navigation: RefObject<Navigation | null>,
  restore: Stick['restore'],
) {
  const restored = useRef<string>(undefined)
  useLayoutEffect(() => {
    const view = scroller.current
    if (!ready || !view) return
    // A pane that stays on the page with the same chat keeps its own scroll position.
    if (restored.current !== key) {
      const saved = savedReading(key)
      const shown = !!saved && showReading(scroller, navigation, saved, restore)
      if (!shown) saveReading(key, null)
      // The assistant tab can move to another chat in place. That chat starts at the end, not where the last one was read.
      if (!shown && restored.current !== undefined) restore(view.scrollHeight)
      restored.current = key
    }
    // Recorded while reading, because the rows of the next chat are already on the page when this effect is cleaned up.
    const record = () => {
      const reading = measureReading(view)
      if (reading !== undefined) saveReading(key, reading)
    }
    view.addEventListener('scroll', record, { passive: true })
    return () => view.removeEventListener('scroll', record)
  }, [key, ready, scroller, navigation, restore])
}
