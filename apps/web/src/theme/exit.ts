// Delay only explicit dismissals. Navigation, errors and replacement views can still unmount immediately.
const closing = new WeakMap<HTMLElement, () => void>()

export function cancelExit(node: HTMLElement | null) {
  if (node) closing.get(node)?.()
}

/** Finds an element that still takes input. One that is only fading out after being closed does not count. */
export const isShowing = (selector: string) =>
  [...document.querySelectorAll(selector)].some((node) => !node.closest('[data-closing]'))

export function dismissAfterExit(node: HTMLElement | null, dismiss: () => void) {
  if (node && closing.has(node)) return
  if (
    !node?.animate ||
    !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ||
    node.closest('.reduce-effects') ||
    document.hidden
  )
    return dismiss()
  const side = node.dataset.region
  const end = side === 'left' ? '-12px 0' : side === 'right' ? '12px 0' : '0 4px'
  const duration = 120
  const animation = node.animate(
    [node.classList.contains('ui-backdrop') ? { opacity: 0 } : { opacity: 0, translate: end }],
    { duration, easing: 'ease-in', fill: 'forwards' },
  )
  const cancel = () => {
    closing.delete(node)
    delete node.dataset.closing
    window.clearTimeout(timer)
    animation.cancel()
  }
  closing.set(node, cancel)
  node.dataset.closing = ''
  const finish = () => {
    if (closing.get(node) !== cancel) return
    cancel()
    if (node.isConnected) dismiss()
  }
  // A suspended timeline must not leave a dialog waiting forever.
  const timer = window.setTimeout(finish, duration + 80)
  void animation.finished.then(finish, finish)
}
