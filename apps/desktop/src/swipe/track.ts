// Pitter input arbitration. Earlier Orca port (MIT) documented in packages/core-runtime/PORTS.md.
import { systemPreferences } from 'electron'
import { SWIPE_GESTURE, SWIPE_LOCK, SWIPE_WHEEL } from './channels.js'
import { SwipeGesture, readSwipeWheel, type SwipeDirection, type SwipeUpdate } from './gesture.js'
import { onTrackpad } from './trackpad.js'

export function trackSwipe({
  contents: page,
  isSuppressed,
  canNavigate = () => true,
  onUpdate,
}: {
  contents: Electron.WebContents
  isSuppressed: () => boolean
  canNavigate?: (direction: SwipeDirection) => boolean
  onUpdate: (update: SwipeUpdate) => void
}) {
  const mac = process.platform === 'darwin'
  if (!mac && process.platform !== 'win32') return () => {}
  let scroll = false,
    touch = false
  let current: SwipeGesture | undefined
  const allowed = () =>
    !page.isDestroyed() && !isSuppressed() && (!mac || systemPreferences.isSwipeTrackingFromScrollEventsEnabled())
  function start() {
    if (current || !scroll || (mac && !touch) || !allowed()) return
    current = new SwipeGesture()
    page.send(SWIPE_GESTURE, current.begin())
  }
  function stop(commit = false) {
    scroll = touch = false
    if (!current) return
    const update = current.end()
    current = undefined
    if (page.isDestroyed()) return
    page.send(SWIPE_GESTURE, null)
    if (update)
      onUpdate(
        commit && allowed() && update.kind === 'commit' && canNavigate(update.direction) ? update : { kind: 'cancel' },
      )
  }
  function cancel() {
    stop()
  }
  const unsubscribe = mac
    ? onTrackpad((phase) => {
        if (phase === 'begin') {
          touch = true
          start()
        } else stop(phase === 'lift')
      })
    : undefined
  if (mac && !unsubscribe) return () => {}
  function input(_: unknown, event: Electron.InputEvent) {
    if (event.type === 'gestureScrollBegin') {
      scroll = true
      start()
    }
    if (event.type === 'gestureScrollEnd') {
      if (!mac) stop(true)
      else if (!touch) scroll = false
    }
  }
  function message(event: Electron.IpcMainEvent, name: string, data: unknown) {
    if (!current || name !== SWIPE_WHEEL || page.isDestroyed() || event.senderFrame !== page.mainFrame) return
    if (!allowed()) return cancel()
    const sample = readSwipeWheel(data)
    if (!sample) return
    const first = current.isDeciding
    const update = current.record(sample)
    if (update?.kind !== 'progress') return
    if (!canNavigate(update.direction)) {
      if (!first) return cancel()
      current = undefined
      page.send(SWIPE_GESTURE, null)
      return
    }
    if (first) page.send(SWIPE_LOCK, sample.gestureId)
    onUpdate(update)
  }
  function navigate(event: { isMainFrame: boolean; isSameDocument: boolean }) {
    if (event.isMainFrame && !event.isSameDocument) cancel()
  }
  function dispose() {
    unsubscribe?.()
    page
      .off('input-event', input)
      .off('ipc-message', message)
      .off('blur', cancel)
      .off('did-start-navigation', navigate)
      .off('destroyed', dispose)
    cancel()
  }
  page
    .on('input-event', input)
    .on('ipc-message', message)
    .on('blur', cancel)
    .on('did-start-navigation', navigate)
    .once('destroyed', dispose)
  return dispose
}
