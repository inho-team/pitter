import { act, render } from '@testing-library/react'
import { useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useStick, type Stick } from '../src/agent/use-stick.js'

let grow: () => void
let stick: Stick
let height: number
/** Positions of the first and second rows in the document. */
let lines: [number, number][]

beforeEach(() => {
  height = 1000
  lines = [
    [0, 350],
    [350, 1000],
  ]
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(run: () => void) {
        grow = run
      }
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

function Pane() {
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const made = useStick(scroller, content)
  useLayoutEffect(() => {
    stick = made
  }, [made])
  return (
    <div ref={scroller} data-testid="s" onScroll={made.onScroll}>
      <div ref={content}>
        <p />
        <p />
      </div>
    </div>
  )
}

function open() {
  const el = render(<Pane />).getByTestId('s')
  let top = 0
  Object.defineProperties(el, {
    scrollHeight: { get: () => height },
    clientHeight: { configurable: true, get: () => 400 },
    scrollTop: {
      get: () => top,
      set: (v: number) => {
        top = Math.max(0, Math.min(v, height - el.clientHeight))
      },
    },
  })
  el.getBoundingClientRect = () => ({ top: 100, bottom: 500 }) as DOMRect
  el.querySelectorAll('p').forEach((p, i) => {
    p.getBoundingClientRect = () => ({ top: 100 + lines[i]![0] - top, bottom: 100 + lines[i]![1] - top }) as DOMRect
  })
  const scroll = () => act(() => void el.dispatchEvent(new Event('scroll', { bubbles: true })))
  const scrollTo = (v: number) => {
    el.scrollTop = v
    scroll()
  }
  return { el, scroll, scrollTo }
}

test('stays at the bottom when content grows while at the bottom', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  height = 1300
  grow()
  expect(el.scrollTop).toBe(900)
})

test('does not lose the bottom when content grows first and the scroll event arrives late', () => {
  const { el, scroll, scrollTo } = open()
  scrollTo(600)
  height = 1300
  scroll()
  grow()
  expect(el.scrollTop).toBe(900)
})

/** Content got shorter, which pulls the position up, and then grew to `next` before the scroll event arrived. */
async function replace(el: HTMLElement, next: number) {
  el.querySelector('p')!.append('formatted')
  await Promise.resolve()
  height = 949
  el.scrollTop = Math.min(el.scrollTop, 549)
  height = next
}

test.each([976, 1000, 1027])(
  'stays at the bottom when content shrinks and is %ipx again before the event',
  async (next) => {
    const { el, scroll } = open()
    act(() => stick.settle())
    await replace(el, next)
    scroll()
    expect(el.scrollTop).toBe(next - 400)
  },
)

test.each([
  ['the user scrolls up', 'wheel'],
  ['a button outside the chat jumps to a message', 'pointerdown'],
])('lets go when %s while content changes', async (_, input) => {
  const { el, scrollTo } = open()
  act(() => stick.settle())
  el.querySelector('p')!.append('more')
  await Promise.resolve()
  const target = input === 'wheel' ? el : document.body
  target.dispatchEvent(new Event(input, { bubbles: true }))
  scrollTo(560)
  height = 1300
  grow()
  expect(el.scrollTop).toBe(560)
})

const key = (on: 'composer' | 'chat', init: KeyboardEventInit) => (el: HTMLElement) => {
  const box = document.body.appendChild(document.createElement('textarea'))
  const target = on === 'composer' ? box : el.querySelector('p')!
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }))
  box.remove()
}
const wheel = (deltaY: number) => (el: HTMLElement) =>
  void el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY }))

test.each([
  ['a letter is typed in the composer', key('composer', { key: 'a' })],
  ['a Korean syllable is composed in the composer', key('composer', { key: 'Process', isComposing: true })],
  ['a space is typed in the composer', key('composer', { key: ' ' })],
  ['a line break is typed in the composer', key('composer', { key: 'Enter', shiftKey: true })],
  ['the caret moves up in the composer', key('composer', { key: 'ArrowUp' })],
  ['text is copied', key('chat', { key: 'c', metaKey: true })],
  ['the wheel turns down', wheel(40)],
])('stays at the bottom when %s and the answer then shrinks', async (_, input) => {
  const { el, scroll } = open()
  act(() => stick.settle())
  input(el)
  await replace(el, 1000)
  scroll()
  expect(el.scrollTop).toBe(600)
})

test.each([
  ['the wheel turns up', wheel(-40)],
  ['a finger drags', (el: HTMLElement) => void el.dispatchEvent(new Event('touchmove', { bubbles: true }))],
  ['the scrollbar is pressed', (el: HTMLElement) => void el.dispatchEvent(new Event('pointerdown', { bubbles: true }))],
  ['Arrow Up is pressed in the chat', key('chat', { key: 'ArrowUp' })],
  ['Page Up is pressed in the chat', key('chat', { key: 'PageUp' })],
  ['Home is pressed in the chat', key('chat', { key: 'Home' })],
  ['Shift and Space are pressed in the chat', key('chat', { key: ' ', shiftKey: true })],
])('lets go at once when %s while content changes', async (_, input) => {
  const { el, scrollTo } = open()
  act(() => stick.settle())
  el.querySelector('p')!.append('more')
  await Promise.resolve()
  input(el)
  scrollTo(560)
  height = 1300
  grow()
  expect(el.scrollTop).toBe(560)
})

test('lets go when Enter in a search field jumps to a message while content changes', async () => {
  const { el, scrollTo } = open()
  act(() => stick.settle())
  el.querySelector('p')!.append('more')
  await Promise.resolve()
  const field = document.body.appendChild(document.createElement('input'))
  field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
  field.remove()
  scrollTo(200)
  height = 1300
  grow()
  expect(el.scrollTop).toBe(200)
})

test('lets go without any input when content changed long ago', async () => {
  const { el, scrollTo } = open()
  act(() => stick.settle())
  el.querySelector('p')!.append('more')
  await Promise.resolve()
  const now = performance.now()
  vi.spyOn(performance, 'now').mockReturnValue(now + 600)
  scrollTo(560)
  vi.restoreAllMocks()
  height = 1300
  grow()
  expect(el.scrollTop).toBe(560)
})

test('leaves the position alone while reading above, and sticks again after returning to the bottom', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(500)
  height = 1300
  grow()
  expect(el.scrollTop).toBe(500)
  scrollTo(896)
  height = 1500
  grow()
  expect(el.scrollTop).toBe(1100)
})

/** Content above the second row grew by delta. */
const push = (delta: number) => {
  height += delta
  lines = [
    [0, 350 + delta],
    [350 + delta, 1000 + delta],
  ]
}

test('keeps the row being read in place when content above grows', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(400)
  push(200)
  grow()
  expect(el.scrollTop).toBe(600)
  grow()
  expect(el.scrollTop).toBe(600)
})

test('keeps the row being read in place when a first row cut off at the top grows', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(250) // The first row is cut off at the top, and the second is visible from its start.
  push(200)
  grow()
  expect(el.scrollTop).toBe(450)
})

test('moves only by the growth when content above grows during a scroll', () => {
  const { el, scroll, scrollTo } = open()
  scrollTo(600)
  scrollTo(500)
  push(200)
  el.scrollTop = 450 // It overlapped with the user scrolling up by 50.
  scroll()
  expect(el.scrollTop).toBe(650)
  grow()
  expect(el.scrollTop).toBe(650)
})

test('does not move when content below the row being read grows', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(400)
  height = 1500
  lines = [
    [0, 350],
    [350, 1500],
  ]
  grow()
  expect(el.scrollTop).toBe(400)
})

test('sticks to the bottom again after sending a message', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(100)
  act(() => stick.follow())
  height = 1200
  grow()
  expect(el.scrollTop).toBe(800)
})

test('hides the jump button within 48px of the bottom and shows it at 49px', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(552)
  expect(stick.showJump).toBe(false)
  scrollTo(551)
  expect(stick.showJump).toBe(true)
  height += 300
  grow()
  expect(el.scrollTop).toBe(551)
  act(() => {
    stick.follow()
    stick.settle()
  })
  expect(stick.showJump).toBe(false)
  expect(el.scrollTop).toBe(900)
})

test('stays put on new messages after scrolling up 5px, and follows again within 4px', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  scrollTo(595)
  act(() => {
    height += 100
    grow()
  })
  expect(el.scrollTop).toBe(595)
  expect(stick.showJump).toBe(true)
  scrollTo(696)
  expect(stick.showJump).toBe(false)
  height += 100
  grow()
  expect(el.scrollTop).toBe(800)
})

test('stays at the bottom even when the browser reduces the scroll first as the editor opens', () => {
  const { el, scrollTo } = open()
  scrollTo(600)
  Object.defineProperty(el, 'clientHeight', { get: () => 450 })
  height = 1050
  scrollTo(556)
  grow()
  expect(el.scrollTop).toBe(600)
})
