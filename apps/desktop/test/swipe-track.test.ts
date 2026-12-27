import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'
import { SWIPE_GESTURE, SWIPE_LOCK, SWIPE_WHEEL } from '../src/swipe/channels.js'
import * as pad from '../src/swipe/trackpad.js'
import { trackSwipe } from '../src/swipe/track.js'

vi.mock('electron', () => ({ systemPreferences: { isSwipeTrackingFromScrollEventsEnabled: () => true } }))
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(process, 'platform', platform)
})

function track(platform = 'darwin') {
  Object.defineProperty(process, 'platform', { value: platform })
  const touches = new EventEmitter()
  if (platform === 'darwin')
    vi.spyOn(pad, 'onTrackpad').mockImplementation((listener) => {
      touches.on('touch', listener)
      return () => touches.off('touch', listener)
    })
  const contents = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn(), isDestroyed: () => false })
  const onUpdate = vi.fn()
  const isSuppressed = vi.fn(() => false)
  const canNavigate = vi.fn(() => true)
  const off = trackSwipe({
    contents: Object.assign(contents, {} as Electron.WebContents),
    onUpdate,
    isSuppressed,
    canNavigate,
  })
  const scroll = (type = 'gestureScrollBegin') => contents.emit('input-event', {}, { type })
  const touch = (phase: pad.TrackpadPhase) => touches.emit('touch', phase)
  const wheel = (deltaX: number, senderFrame = contents.mainFrame) => {
    const gestureId = contents.send.mock.calls.find(([channel]) => channel === SWIPE_GESTURE)?.[1]
    contents.emit('ipc-message', { senderFrame }, SWIPE_WHEEL, { gestureId, deltaX, deltaY: 0, blocked: false })
  }
  return { contents, onUpdate, isSuppressed, canNavigate, off, scroll, touch, wheel, touches }
}

test.each(['early', 'late'])('one lock and one commit for %s touch, ignoring subframes and momentum', (order) => {
  const { contents, onUpdate, off, touch, scroll, wheel, touches } = track()
  if (order === 'early') touch('begin')
  scroll()
  if (order === 'late') touch('begin')
  const id = contents.send.mock.calls[0]![1]
  expect(contents.send).toHaveBeenCalledWith(SWIPE_GESTURE, expect.any(Number))
  wheel(-180, {})
  expect(onUpdate).not.toHaveBeenCalled()
  wheel(-60)
  wheel(-80)
  expect(contents.send.mock.calls).toEqual([
    [SWIPE_GESTURE, id],
    [SWIPE_LOCK, id],
  ])
  touch('lift')
  wheel(-40)
  scroll('gestureScrollEnd')
  expect(onUpdate.mock.calls.map(([u]) => u.kind)).toEqual(['progress', 'progress', 'commit'])
  expect(onUpdate).toHaveBeenLastCalledWith({ kind: 'commit', direction: 'back' })
  expect(contents.send).toHaveBeenLastCalledWith(SWIPE_GESTURE, null)
  off()
  expect(contents.listenerCount('ipc-message')).toBe(0)
  expect(touches.listenerCount('touch')).toBe(0)
})

test.each(['blur', 'navigation', 'suppression', 'cancel'])('an armed gesture cancels on %s', (reason) => {
  const { contents, onUpdate, off, touch, scroll, wheel, isSuppressed } = track()
  touch('begin')
  scroll()
  wheel(140)
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'progress' }))
  if (reason === 'blur') contents.emit('blur')
  if (reason === 'navigation') contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  if (reason === 'suppression') isSuppressed.mockReturnValue(true)
  if (reason === 'cancel') touch('cancel')
  touch('lift')
  expect(onUpdate).toHaveBeenLastCalledWith({ kind: 'cancel' })
  expect(onUpdate).toHaveBeenCalledTimes(2)
  off()
})

test('a missing history destination leaves scrolling unlocked', () => {
  const { contents, onUpdate, off, touch, scroll, wheel, canNavigate } = track()
  canNavigate.mockReturnValue(false)
  scroll()
  expect(contents.send).not.toHaveBeenCalled()
  touch('begin')
  wheel(-150)
  touch('lift')
  expect(canNavigate).toHaveBeenCalledWith('back')
  expect(contents.send).not.toHaveBeenCalledWith(SWIPE_LOCK, expect.anything())
  expect(onUpdate).not.toHaveBeenCalled()
  off()
})

test('Windows scroll phases commit without a native touch callback and ignore trailing momentum', () => {
  const { scroll, wheel, onUpdate, off } = track('win32')
  scroll()
  wheel(140)
  expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'progress', direction: 'forward' }))
  scroll('gestureScrollEnd')
  wheel(80)
  expect(onUpdate.mock.calls.map(([u]) => u.kind)).toEqual(['progress', 'commit'])
  off()
})
