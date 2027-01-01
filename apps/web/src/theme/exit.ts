// Delay only explicit dismissals. Navigation, errors and replacement views can still unmount immediately.
const closing = new WeakSet<HTMLElement>()

export function dismissAfterExit(node: HTMLElement | null, dismiss: () => void) {
  if (node && closing.has(node)) return
  if (
    !node?.animate ||
    !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ||
    node.closest('.reduce-effects') ||
    document.hidden
  )
    return dismiss()
  closing.add(node)
  const side = node.dataset.region
  const end = side === 'left' ? '-12px 0' : side === 'right' ? '12px 0' : '0 4px'
  const duration = 120
  const animation = node.animate(
    [node.classList.contains('ui-backdrop') ? { opacity: 0 } : { opacity: 0, translate: end }],
    { duration, easing: 'ease-in', fill: 'forwards' },
  )
  const finish = () => {
    if (!closing.delete(node)) return
    window.clearTimeout(timer)
    animation.cancel()
    if (node.isConnected) dismiss()
  }
  // A suspended timeline must not leave a dialog waiting forever.
  const timer = window.setTimeout(finish, duration + 80)
  void animation.finished.then(finish, finish)
}
