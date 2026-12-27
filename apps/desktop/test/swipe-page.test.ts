// @vitest-environment jsdom
import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'
import { drawSwipeArrow } from '../src/swipe/arrow.js'
import { SWIPE_GESTURE, SWIPE_LOCK, SWIPE_SHOW, SWIPE_WHEEL } from '../src/swipe/channels.js'
import { watchSwipeWheel } from '../src/swipe/wheel.js'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

test('the history indicator changes sides, cancels stale removal and respects reduced motion', () => {
  vi.useFakeTimers()
  const ipc = new EventEmitter()
  let reduced = false
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  const shadows = vi.spyOn(Element.prototype, 'attachShadow')
  drawSwipeArrow({ on: vi.fn().mockImplementation(ipc.on.bind(ipc)) })
  const show = (v: object | null) => ipc.emit(SWIPE_SHOW, {}, v)
  show({ direction: 'back', progress: 0.5 })
  const first = document.querySelector('pitter-swipe')!
  expect(first.shadowRoot).toBeNull()
  const root: ShadowRoot = shadows.mock.results[0]!.value
  const dot = root.querySelector('div')!
  expect(dot.style.left).toBe('0px')
  show(null)
  expect(dot.style.opacity).toBe('0')
  reduced = true
  show({ direction: 'back', progress: 0.5 })
  vi.advanceTimersByTime(200)
  expect(first.isConnected).toBe(true)
  expect(dot.style.opacity).toBe('0.625')
  show({ direction: 'forward', progress: 1.2 })
  expect(first.isConnected).toBe(false)
  const next: ShadowRoot = shadows.mock.results[1]!.value
  expect(next.querySelector('div')!.style.right).toBe('0px')
  show(null)
  vi.advanceTimersByTime(180)
  expect(document.querySelector('pitter-swipe')).toBeNull()
})

test('wheel arbitration respects horizontal scroll origins and restores only its own locks', () => {
  vi.useFakeTimers()
  const ipc = Object.assign(new EventEmitter(), { send: vi.fn() })
  const listeners = vi.spyOn(window, 'addEventListener')
  watchSwipeWheel({ on: vi.fn().mockImplementation(ipc.on.bind(ipc)), send: ipc.send })
  const handler = listeners.mock.calls.find(([name]) => name === 'wheel')![1]
  if (typeof handler !== 'function') throw new Error('missing wheel listener')
  const box = document.createElement('div')
  document.body.append(box)
  box.style.cssText = 'overflow-x:auto;overflow-y:scroll;scrollbar-gutter:stable'
  Object.defineProperties(box, {
    scrollWidth: { value: 300 },
    clientWidth: { value: 100 },
    scrollHeight: { value: 500 },
    clientHeight: { value: 100 },
  })
  const path = [box, document.body, document.documentElement, document, window]
  // jsdom synthetic events are untrusted. Feed native wheel samples to the registered callback.
  const wheel = (deltaX: number, extra: object = {}) => {
    const event = Object.assign(
      {
        isTrusted: true,
        deltaX,
        deltaY: 1,
        deltaMode: 0,
        defaultPrevented: false,
        composedPath: () => path,
        stopImmediatePropagation: vi.fn(),
      },
      extra,
    )
    Reflect.apply(handler, window, [event])
    return event
  }
  ipc.emit(SWIPE_GESTURE, {}, 7)
  box.dispatchEvent(new WheelEvent('wheel', { deltaX: 5, bubbles: true }))
  vi.runOnlyPendingTimers()
  expect(ipc.send).not.toHaveBeenCalled()
  for (const [css, delta, blocked] of [
    ['direction:ltr', -10, false],
    ['direction:ltr', 10, true],
    ['direction:rtl', -10, true],
    ['display:flex;flex-direction:row-reverse', 10, false],
    ['writing-mode:vertical-rl', 10, false],
  ] as const) {
    box.style.cssText = 'overflow-x:auto;overflow-y:scroll;scrollbar-gutter:stable;' + css
    wheel(delta)
    vi.runOnlyPendingTimers()
    expect(ipc.send).toHaveBeenLastCalledWith(SWIPE_WHEEL, { gestureId: 7, deltaX: delta, deltaY: 1, blocked })
  }
  wheel(10).defaultPrevented = true
  vi.runOnlyPendingTimers()
  expect(ipc.send).toHaveBeenLastCalledWith(SWIPE_WHEEL, expect.objectContaining({ blocked: true }))
  ipc.emit(SWIPE_LOCK, {}, 6)
  expect(box.style.overflowY).toBe('scroll')
  ipc.emit(SWIPE_LOCK, {}, 7)
  expect(box.style.overflowY).toBe('hidden')
  expect(wheel(5).stopImmediatePropagation).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('blur'))
  expect(wheel(2).stopImmediatePropagation).not.toHaveBeenCalled()
  // jsdom discards the important priority on overflow-y, so supply a fresh scroller for the next lock.
  box.style.overflowY = 'scroll'
  wheel(2)
  ipc.emit(SWIPE_LOCK, {}, 7)
  box.style.overflowY = 'auto'
  ipc.emit(SWIPE_GESTURE, {}, null)
  expect(box.style.overflowY).toBe('auto')
  ipc.send.mockClear()
  vi.runOnlyPendingTimers()
  expect(ipc.send).not.toHaveBeenCalled()
})
