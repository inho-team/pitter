import { useEffect, type RefObject } from 'react'

/**
 * Closes a small menu on Esc, an outside press or focus leaving it. Opening moves focus to the first item, and
 * Esc returns it to the button that opened the menu (the first button in `root`).
 */
export function useMenuDismiss(
  root: RefObject<HTMLElement | null>,
  menu: string,
  open: boolean,
  setOpen: (open: boolean) => void,
) {
  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>(`${menu} button:enabled`)?.focus({ preventScroll: true })
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      root.current?.querySelector('button')?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [root, menu, open, setOpen])
}
