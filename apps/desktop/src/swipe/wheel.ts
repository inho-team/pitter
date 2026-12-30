// Pitter page input. Earlier Orca port (MIT) documented in packages/core-runtime/PORTS.md.
import type { IpcRenderer } from 'electron'
import { SWIPE_GESTURE, SWIPE_LOCK, SWIPE_WHEEL } from './channels.js'

function consumes(element: Element, x: number) {
  const span = element.scrollWidth - element.clientWidth
  const css = getComputedStyle(element)
  if (element !== document.scrollingElement && !/^(auto|scroll|overlay)$/.test(css.overflowX)) return false
  if (/^(contain|none)$/.test(css.overscrollBehaviorX)) return true
  if (span <= 1) return false
  const reverse = css.writingMode.startsWith('vertical')
    ? css.writingMode.endsWith('-rl')
    : (css.direction === 'rtl') !== (css.display.includes('flex') && css.flexDirection === 'row-reverse')
  const position = element.scrollLeft + (reverse ? span : 0)
  return x > 0 ? position < span - 1 : x < 0 && position > 1
}

function freeze(path: Element[]) {
  const release: Array<() => void> = []
  for (const item of path) {
    if (!(item instanceof HTMLElement) || item.scrollHeight <= item.clientHeight) continue
    if (item !== document.scrollingElement && !/^(scroll|auto|overlay)$/.test(getComputedStyle(item).overflowY))
      continue
    const style = item.style
    const priority = style.getPropertyPriority('overflow-y'),
      before = style.overflowY
    style.setProperty('overflow-y', 'hidden', 'important')
    release.push(() => {
      if (style.overflowY === 'hidden' && style.getPropertyPriority('overflow-y') === 'important')
        style.setProperty('overflow-y', before, priority)
    })
  }
  return () => release.forEach((fn) => fn())
}
export function watchSwipeWheel(ipc: Pick<IpcRenderer, 'on' | 'send'>) {
  let id: number | null = null
  let path: Element[] = []
  let release: (() => void) | undefined
  function reset() {
    release?.()
    release = undefined
    path = []
    id = null
  }
  window.addEventListener('blur', reset)
  window.addEventListener('pagehide', reset)
  ipc.on(SWIPE_GESTURE, (_, value) => {
    reset()
    if (Number.isSafeInteger(value) && value > 0) id = value
  })
  ipc.on(SWIPE_LOCK, (_, value) => {
    if (id !== null && value === id && !release) release = freeze(path)
  })
  window.addEventListener(
    'wheel',
    (event) => {
      if (!event.isTrusted || id === null) return
      const gestureId = id
      const { deltaX, deltaY } = event
      path = event.composedPath().filter((v): v is Element => v instanceof Element)
      const blocked =
        event.deltaMode !== 0 ||
        event.ctrlKey ||
        event.shiftKey ||
        event.metaKey ||
        path.some((element) => consumes(element, deltaX))
      const locked = !!release
      if (locked) {
        event.preventDefault?.()
        event.stopImmediatePropagation()
      }
      // Let the page claim the event before sending it to the history controller.
      window.setTimeout(() => {
        if (id === gestureId)
          ipc.send(SWIPE_WHEEL, { gestureId, deltaX, deltaY, blocked: !locked && (blocked || event.defaultPrevented) })
      }, 0)
    },
    { capture: true, passive: false },
  )
}
