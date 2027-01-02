import { useLayoutEffect, useRef, useState } from 'react'

/**
 * The width of the tabs alone. scrollWidth also counts the selection marker while it slides in from a tab that was just
 * closed, which would turn the scroll arrows on and off endlessly.
 */
function widthOf(strip: HTMLElement) {
  const tabs = strip.querySelectorAll('[data-tab]')
  const first = tabs[0]?.getBoundingClientRect()
  const last = tabs[tabs.length - 1]?.getBoundingClientRect()
  return first && last ? Math.min(strip.scrollWidth, Math.round(last.right - first.left)) : strip.scrollWidth
}

/** Scrolls the selected tab into view only when the tab or the window size changes. */
export function useTabStrip(activeId: string | undefined, activeIndex: number, count: number) {
  const strip = useRef<HTMLDivElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const from = previous.current
    const to = strip.current?.querySelector<HTMLElement>('[data-active=true]') ?? null
    previous.current = to
    if (!from?.isConnected || !to || from === to || to.closest('.reduce-effects')) return
    const line = to.querySelector<HTMLElement>('.tab-indicator')
    if (!line?.animate || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return
    // Both tabs scroll together. Measure before reveal() scrolls the strip.
    const delta = from.offsetLeft + from.offsetWidth / 2 - (to.offsetLeft + to.offsetWidth / 2)
    const slide = line.animate(
      [
        { transform: `translateX(${delta}px)`, opacity: 0 },
        { opacity: 1, offset: 0.35 },
        { transform: 'none', opacity: 0 },
      ],
      {
        duration: 200,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
      },
    )
    return () => slide.cancel()
  }, [activeId])
  const [edges, setEdges] = useState({ left: false, right: false })
  const overflow = edges.left || edges.right
  useLayoutEffect(() => {
    const el = strip.current
    if (!el) return
    function measure() {
      if (!el) return
      // Restores the full width as soon as every tab fits without the arrows (24px each) and More (30px).
      const fits = widthOf(el) <= el.clientWidth + (overflow ? 48 + 30 : 0)
      const left = !fits && el.scrollLeft > 0.5
      const right = !fits && widthOf(el) - el.clientWidth - el.scrollLeft > 0.5
      setEdges((old) => (old.left === left && old.right === right ? old : { left, right }))
    }
    function reveal() {
      if (!el) return
      const tab = el.querySelector<HTMLElement>('[data-active=true]')
      if (tab) {
        const box = tab.getBoundingClientRect()
        const bounds = el.getBoundingClientRect()
        if (box.left < bounds.left) el.scrollLeft += box.left - bounds.left
        else if (box.right > bounds.right) el.scrollLeft += box.right - bounds.right
      }
      measure()
    }
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1)
    }
    reveal()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(reveal)
    observer?.observe(el)
    el.addEventListener('scroll', measure)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer?.disconnect()
      el.removeEventListener('scroll', measure)
      el.removeEventListener('wheel', wheel)
    }
  }, [activeId, activeIndex, count, overflow])
  const scroll = (dir: number) => {
    const el = strip.current
    if (el) el.scrollLeft += dir * Math.max(94, el.clientWidth * 0.75)
  }
  return { strip, edges, overflow, scroll }
}
